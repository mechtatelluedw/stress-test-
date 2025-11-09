// worker.js — WebWorker: нагрузка с настраиваемой интенсивностью
let running = false;
let intensity = 1;

function heavyChunk(intensityLocal) {
  // один блок вычислений; чем выше intensityLocal — тем больше операций
  let a = 0.0;
  const t0 = Date.now();
  // варьируем число итераций по intensity
  const outer = 200 * intensityLocal;
  for (let o = 0; o < outer && running; o++) {
    for (let i = 0; i < 4000; i++) {
      // смесь математических операций
      a += Math.sin(i + o) * Math.log(1 + i) - Math.sqrt(i + 1.0);
      a = a - Math.floor(a);
    }
    // ежечасная прерывание для отзывчивости
    if (Date.now() - t0 > 300) break;
  }
  return a;
}

function loop() {
  if (!running) return;
  const it = heavyChunk(intensity);
  postMessage({ type: 'perf', iterations: it });
  setTimeout(loop, 0);
}

onmessage = (e) => {
  if (e.data && e.data.cmd === 'start') {
    running = true;
    intensity = Math.max(1, Number(e.data.intensity) || 1);
    loop();
  } else if (e.data && e.data.cmd === 'stop') {
    running = false;
    close();
  }
};