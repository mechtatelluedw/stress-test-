// ui.js — helper for responsive UI behaviour and convenient controls.
// Updated: removed any automatic collapse/auto-hide behaviour. Controls only change when user toggles them.

(function(){
  // elements
  const controls = document.getElementById('controls');
  const controlsToggle = document.getElementById('controlsToggle');
  const fullscreenBtn = document.getElementById('fullscreenBtn');
  const countRange = document.getElementById('countRange');
  const countInput = document.getElementById('countInput');
  const presets = document.querySelectorAll('#controls .presets button');
  const startBtn = document.getElementById('startBtn');
  const stopBtn = document.getElementById('stopBtn');
  const workersInput = document.getElementById('workersInput');
  const overlayInfo = document.getElementById('overlayInfo');
  const fpsEl = document.getElementById('fpsDisplay');

  // No auto-collapse: user controls panel only via toggle button or keyboard shortcut.
  // keep sliders & inputs in sync
  if (countRange && countInput) {
    countRange.addEventListener('input', () => {
      countInput.value = countRange.value;
      overlayInfo.textContent = `Instances: ${countRange.value}`;
      overlayInfo.style.opacity = 1;
      clearTimeout(window._overlayHideTimer);
      window._overlayHideTimer = setTimeout(() => overlayInfo.style.opacity = 0, 800);
    });
    countInput.addEventListener('change', () => {
      let v = parseInt(countInput.value) || 100;
      v = Math.max(100, Math.min(50000, v));
      countInput.value = v;
      countRange.value = v;
    });
  }

  // presets: set appropriate values (without touching app.js)
  const presetMap = {
    low:   { instances: 500, agg: false, workload: 'both', workers: 0, maxTime: 60 },
    med:   { instances: 3000, agg: false, workload: 'both', workers: 0, maxTime: 120 },
    high:  { instances: 9000, agg: true,  workload: 'both', workers: 0, maxTime: 180 },
    xtreme:{ instances: 20000, agg: true, workload: 'both', workers: 0, maxTime: 300 }
  };
  presets.forEach(btn => btn.addEventListener('click', () => {
    const key = btn.getAttribute('data-preset');
    const cfg = presetMap[key];
    if (!cfg) return;
    countInput.value = cfg.instances;
    if (countRange) countRange.value = cfg.instances;
    const aggEl = document.getElementById('aggMode');
    if (aggEl) aggEl.checked = cfg.agg;
    const workEl = document.getElementById('workSelect');
    if (workEl) workEl.value = cfg.workload;
    const maxEl = document.getElementById('maxTime');
    if (maxEl) maxEl.value = cfg.maxTime;
    if (workersInput) workersInput.value = cfg.workers;
    overlayInfo.textContent = `${key.toUpperCase()} · ${cfg.instances} instances`;
    overlayInfo.style.opacity = 1;
    clearTimeout(window._overlayHideTimer);
    window._overlayHideTimer = setTimeout(() => overlayInfo.style.opacity = 0, 1200);
  }));

  // fullscreen toggle (works on mobile and desktop)
  if (fullscreenBtn) {
    fullscreenBtn.addEventListener('click', async () => {
      try {
        if (!document.fullscreenElement) {
          await document.documentElement.requestFullscreen();
        } else {
          await document.exitFullscreen();
        }
      } catch (e) {
        console.warn('Fullscreen failed', e);
      }
    });
  }

  // collapse controls for more viewport on mobile — only on explicit user action
  if (controlsToggle) {
    controlsToggle.addEventListener('click', () => {
      const isCollapsed = controls.classList.toggle('collapsed');
      controlsToggle.setAttribute('aria-expanded', (!isCollapsed).toString());
      // show a brief overlay hint
      overlayInfo.textContent = isCollapsed ? 'Controls hidden' : 'Controls shown';
      overlayInfo.style.opacity = 1;
      clearTimeout(window._overlayHideTimer);
      window._overlayHideTimer = setTimeout(() => overlayInfo.style.opacity = 0, 900);
    });
  }

  // keyboard shortcuts: M toggles controls, F toggles fullscreen
  window.addEventListener('keydown', (e) => {
    if (e.key === 'm' || e.key === 'M') {
      controls.classList.toggle('collapsed');
    }
    if (e.key === 'f' || e.key === 'F') {
      if (fullscreenBtn) fullscreenBtn.click();
    }
  });

  // show live FPS in overlay briefly (app.js updates #fpsDisplay)
  // add small pulse when fps drops
  let prevFPS = null;
  if (fpsEl) {
    const fpsObserver = new MutationObserver(() => {
      const text = fpsEl.textContent || '';
      overlayInfo.textContent = text;
      overlayInfo.style.opacity = 1;
      clearTimeout(window._overlayHideTimer);
      window._overlayHideTimer = setTimeout(() => overlayInfo.style.opacity = 0, 800);
      const match = text.match(/FPS:\s*([\d.]+)/i);
      if (match) {
        const v = parseFloat(match[1]);
        if (prevFPS !== null && v < prevFPS - 10) {
          overlayInfo.style.background = 'rgba(255,80,80,0.12)';
          setTimeout(()=> overlayInfo.style.background = '', 600);
        }
        prevFPS = v;
      }
    });
    fpsObserver.observe(fpsEl, { childList:true, subtree:true, characterData:true });
  }

  // workersInput helper: 0 means auto (app.js should interpret 0 as auto)
  if (workersInput) {
    workersInput.addEventListener('change', () => {
      const v = Math.max(0, Math.min(32, parseInt(workersInput.value) || 0));
      workersInput.value = v;
    });
  }

  // Keep UI hint about start/stop
  const setBtnStates = () => {
    if (startBtn) {
      overlayInfo.textContent = startBtn.disabled ? 'Running' : 'Press Start';
      overlayInfo.style.opacity = 1;
      setTimeout(()=> overlayInfo.style.opacity = 0, 700);
    }
  };
  // observe start/stop button disabled attribute changes
  try {
    const obs = new MutationObserver(setBtnStates);
    if (startBtn) obs.observe(startBtn, { attributes:true, attributeFilter:['disabled'] });
  } catch (e) { /* ignore if unavailable */ }

  // touch friendly: make label taps toggle checkbox but avoid interfering with inputs
  document.querySelectorAll('#controls .field').forEach(f => {
    f.addEventListener('click', (e) => {
      // if clicking directly on an input/select/button, ignore
      const target = e.target;
      if (!target) return;
      const tag = target.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'BUTTON' || target.closest('select') || target.closest('input')) return;
      const cb = f.querySelector('input[type="checkbox"]');
      if (cb) cb.checked = !cb.checked;
    });
  });

  // expose small helper to set overlay text externally if needed
  window.UIHelper = {
    showOverlay: (text, ms=800) => {
      overlayInfo.textContent = text;
      overlayInfo.style.opacity = 1;
      clearTimeout(window._overlayHideTimer);
      window._overlayHideTimer = setTimeout(() => overlayInfo.style.opacity = 0, ms);
    },
    setInstances: (v) => {
      v = Math.max(100, Math.min(50000, parseInt(v) || 1000));
      if (countInput) countInput.value = v;
      if (countRange) countRange.value = v;
    }
  };

  // initialize range value from countInput (preserve previous app defaults)
  try {
    if (countInput && countRange) {
      countRange.value = parseInt(countInput.value) || countRange.value;
    }
  } catch (e) { /* ignore */ }

  // accessibility: mark main controls region focusable
  if (controls) controls.setAttribute('tabindex', '-1');

  // Done — no auto-collapse logic remains. Controls change only when user toggles.
})();