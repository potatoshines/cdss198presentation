(async function () {
const root = document.documentElement;
try {
const [THREE, { EffectComposer }, { RenderPass }, { UnrealBloomPass }, { OutputPass }] = await Promise.all([
  import('three'),
  import('three/addons/postprocessing/EffectComposer.js'),
  import('three/addons/postprocessing/RenderPass.js'),
  import('three/addons/postprocessing/UnrealBloomPass.js'),
  import('three/addons/postprocessing/OutputPass.js')
]);

function main(){
  const deck = window.__deck || { p:0, mx:0, my:0 };
  const canvas = document.getElementById('gl');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const small = matchMedia('(max-width: 760px)').matches;
  const coarse = matchMedia('(pointer: coarse)').matches;

  const probe = document.createElement('canvas');
  if (!(probe.getContext('webgl2') || probe.getContext('webgl'))) { root.classList.add('no-gl'); return; }

  const renderer = new THREE.WebGLRenderer({ canvas, antialias:false, alpha:false, powerPreference:'high-performance', stencil:false });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  let PR = Math.min(window.devicePixelRatio || 1, small ? 1.5 : 1.6);
  renderer.setPixelRatio(PR);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x05050b);
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 400);

  /* ---------------- helpers ---------------- */
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const smooth = f => f * f * (3 - 2 * f);
  const LAST = 5;
  const sceneEnd = Number(deck.sceneEnd);
  /* optional: data-scene-map="0,2,3,5" picks which story stage each slide shows */
  const sceneMap = (canvas.dataset.sceneMap || '').split(',').filter(s => s.trim() !== '').map(Number);
  function seg(p) {
    if (sceneMap.length > 1) {
      const i = Math.min(sceneMap.length - 2, Math.max(0, Math.floor(p)));
      return [sceneMap[i], sceneMap[i + 1], smooth(clamp(p - i, 0, 1))];
    }
    if (sceneEnd) return [0, sceneEnd, smooth(clamp(p, 0, 1))];
    const i = Math.min(LAST - 1, Math.floor(p));
    return [i, i + 1, smooth(clamp(p - i, 0, 1))];
  }
  function kf(arr, p) {
    const [start, end, f] = seg(p);
    return arr[start] + (arr[end] - arr[start]) * f;
  }
  const lin = hex => new THREE.Color(hex); // three converts sRGB hex -> linear

  /* ---------------- nebula sky ---------------- */
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { uTime: { value: 0 }, uWarm: { value: 0 } },
    vertexShader: `varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }`,
    fragmentShader: `
      uniform float uTime, uWarm; varying vec3 vDir;
      float h(vec3 p){ p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      float n(vec3 x){ vec3 i = floor(x), f = fract(x); f = f*f*(3.-2.*f);
        return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),
                   mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y),f.z); }
      float fbm(vec3 p){ float a = .5, s = 0.; for (int i = 0; i < 5; i++){ s += a * n(p); p *= 2.03; a *= .5; } return s; }
      void main(){
        vec3 d = normalize(vDir); float t = uTime * .012;
        float a = fbm(d * 2.1 + vec3(t, 0., -t));
        float b = fbm(d * 3.4 - vec3(0., t * 1.3, t) + a);
        vec3 col = vec3(.010, .010, .026);
        col += vec3(.85, .16, .40) * pow(smoothstep(.42, .95, a), 2.) * (.20 + .10 * uWarm);
        col += vec3(.30, .20, .85) * pow(smoothstep(.40, .92, b), 2.) * .18;
        col += vec3(.10, .28, .80) * smoothstep(.50, 1., a * b * 1.7) * .10;
        gl_FragColor = vec4(col, 1.);
      }`
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(160, 48, 32), skyMat);
  scene.add(sky);

  /* ---------------- glowing point material ---------------- */
  function glowMaterial(twinkle){
    return new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uVH: { value: 1 }, uTw: { value: twinkle }, uOpacity: { value: 1 } },
      vertexShader: `
        attribute float aSize; attribute vec3 aColor; attribute float aAlpha; attribute float aSeed;
        uniform float uTime, uVH, uTw; varying vec3 vC; varying float vA;
        void main(){
          vec4 mv = modelViewMatrix * vec4(position, 1.);
          gl_Position = projectionMatrix * mv;
          float tw = 1. - uTw * .5 * (1. + sin(uTime * (.6 + aSeed * 1.7) + aSeed * 40.));
          gl_PointSize = clamp(aSize * projectionMatrix[1][1] * uVH * .5 / max(-mv.z, .1), 0., 220.);
          vC = aColor; vA = aAlpha * tw;
        }`,
      fragmentShader: `
        uniform float uOpacity; varying vec3 vC; varying float vA;
        void main(){
          float d = length(gl_PointCoord - .5) * 2.;
          float a = exp(-d * d * 5.) * (1. - smoothstep(.55, 1., d)) + (1. - smoothstep(0., .16, d)) * .9;
          a *= vA * uOpacity;
          if (a < .004) discard;
          gl_FragColor = vec4(vC * a, a);
        }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
    });
  }
  function pointsGeo(n){
    const g = new THREE.BufferGeometry();
    const mk = (name, size) => { const a = new THREE.BufferAttribute(new Float32Array(n * size), size); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(name, a); return a; };
    return { g, pos: mk('position', 3), col: mk('aColor', 3), size: mk('aSize', 1), alpha: mk('aAlpha', 1), seed: mk('aSeed', 1) };
  }
  const glowMats = [];

  /* ---------------- stars ---------------- */
  const NS = small ? 1300 : 2600;
  const stars = pointsGeo(NS);
  for (let i = 0; i < NS; i++) {
    const u = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2, r = 35 + Math.random() * 90, s = Math.sqrt(1 - u * u);
    stars.pos.setXYZ(i, r * s * Math.cos(th), r * u, r * s * Math.sin(th));
    const tint = Math.random();
    const c = tint < .12 ? [1, .55, .75] : tint < .25 ? [.6, .75, 1] : [1, 1, 1];
    const k = .45 + Math.random() * .5;
    stars.col.setXYZ(i, c[0] * k, c[1] * k, c[2] * k);
    stars.size.setX(i, .12 + Math.pow(Math.random(), 3) * .55);
    stars.alpha.setX(i, .35 + Math.random() * .65);
    stars.seed.setX(i, Math.random());
  }
  const starMat = glowMaterial(1); glowMats.push(starMat);
  const starPts = new THREE.Points(stars.g, starMat); starPts.frustumCulled = false;
  scene.add(starPts);

  /* ---------------- team ---------------- */
  const TEAM = [
    { name: 'Shin',   hex: '#2f7df6' },
    { name: 'Khanh',  hex: '#e5447f' },
    { name: 'Aaron',  hex: '#12a98a' },
    { name: 'Wesley', hex: '#e08a00' },
    { name: 'Nhung',  hex: '#7a56e0' }
  ];
  const NM = TEAM.length, STEP = Math.PI * 2 / NM;
  const stays = k => k === 1 || k === 4; /* Khanh and Nhung did not go to the research event */
  const teamGroup = new THREE.Group(); scene.add(teamGroup);
  const coreGeo = new THREE.SphereGeometry(.24, 40, 20);
  const ringGeo = new THREE.TorusGeometry(.5, .012, 8, 96);
  TEAM.forEach((m, k) => {
    m.color = lin(m.hex);
    m.obj = new THREE.Group();
    m.core = new THREE.Mesh(coreGeo, new THREE.MeshBasicMaterial({ color: m.color.clone().multiplyScalar(2.0) }));
    m.ring1 = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: m.color.clone().multiplyScalar(1.6), transparent: true, opacity: .8, depthWrite: false, blending: THREE.AdditiveBlending }));
    m.ring2 = m.ring1.clone(); m.ring2.material = m.ring1.material.clone(); m.ring2.scale.setScalar(.72);
    m.ring1.rotation.x = 1.1 + k * .3; m.ring2.rotation.y = .9 + k * .4;
    m.obj.add(m.core, m.ring1, m.ring2);
    m.pos = new THREE.Vector3(); m.tmpA = new THREE.Vector3(); m.tmpB = new THREE.Vector3();
    teamGroup.add(m.obj);
  });
  const halo = pointsGeo(NM);
  TEAM.forEach((m, k) => { halo.col.setXYZ(k, m.color.r * 2.2 + .04, m.color.g * 2.2 + .04, m.color.b * 2.2 + .04); halo.size.setX(k, 3.2); halo.alpha.setX(k, .8); halo.seed.setX(k, k / NM); });
  const haloMat = glowMaterial(0); glowMats.push(haloMat);
  const haloPts = new THREE.Points(halo.g, haloMat); haloPts.frustumCulled = false; scene.add(haloPts);

  const scatter = [[-6.6, 3.3, -4], [5.4, -2.8, -1.5], [-3.8, -4.3, 2.4], [6.6, 4.3, -6], [.9, 5.3, -6.5]];
  const visitDir = [new THREE.Vector3(.55, .6, .55).normalize(), null, new THREE.Vector3(.95, -.15, .3).normalize(), new THREE.Vector3(.4, -.75, .55).normalize()];
  function stagePos(k, s, t, o){
    switch (s) {
      case 0: o.set(scatter[k][0] * scatterX + Math.sin(t * .4 + k) * .45, scatter[k][1] + Math.cos(t * .35 + k * 2) * .45, scatter[k][2]); break;
      case 1: { const a = k * STEP + Math.PI / 2 + t * .12; o.set(Math.cos(a) * 2.2, Math.sin(a) * 1.8, Math.sin(t * .6 + k) * .6); break; }
      case 2: if (k === 1) o.set(-1.6 + Math.sin(t * .5) * .2, -.3 + Math.cos(t * .4) * .15, 2.4);
              else if (k === 4) o.set(-.2 + Math.cos(t * .45) * .2, -1.25 + Math.sin(t * .5) * .15, 2.1);
              else { o.copy(visitDir[k]).multiplyScalar(5.2); if (scatterX < 1) o.y = Math.max(o.y, -1.1); o.y += Math.sin(t * .5 + k) * .25; } break; /* portrait: keep visitors above the text */
      case 3: { const a = k * STEP + t * .25; o.set(Math.cos(a) * 2.4, -1.6 + Math.sin(t * .8 + k) * .12, Math.sin(a) * 2.4); break; }
      case 4: { const a = k * STEP + t * .3; o.set(-2.6 + Math.cos(a) * .9, Math.sin(a) * .9, Math.sin(a * 1.3) * .45); break; }
      default: { const a = k * STEP + t * .35; o.set(Math.cos(a) * 3.1, Math.sin(a * 2 + k) * .4, Math.sin(a) * 3.1); }
    }
    return o;
  }

  /* ---------------- research cloud (graduate students' projects) ---------------- */
  const NT = small ? 72 : 112;
  const topics = pointsGeo(NT);
  const tBase = [], tPos = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let j = 0; j < NT; j++) {
    const y = 1 - (j / (NT - 1)) * 2, r = Math.sqrt(1 - y * y), th = golden * j;
    const R = 6.8 + (Math.random() - .5) * 1.8;
    tBase.push(new THREE.Vector3(Math.cos(th) * r * R, y * R * .82, Math.sin(th) * r * R));
    tPos.push(new THREE.Vector3());
    topics.seed.setX(j, Math.random());
  }
  const NC = 9; const chosen = new Map();
  for (let c = 0; c < NC; c++) chosen.set(Math.floor((c + .5) * NT / NC), c);
  const topicMat = glowMaterial(.35); glowMats.push(topicMat);
  const topicPts = new THREE.Points(topics.g, topicMat); topicPts.frustumCulled = false; scene.add(topicPts);
  const PALE = new THREE.Color(.5, .57, .98), PINK = new THREE.Color(1.5, .32, .7);

  /* ---------------- proposal crystal ---------------- */
  const crystal = new THREE.Group(); scene.add(crystal);
  const icoGeo = new THREE.IcosahedronGeometry(1, 0);
  const fresnel = (rgb, base) => new THREE.ShaderMaterial({
    uniforms: { uA: { value: 0 }, uC: { value: new THREE.Color(...rgb) }, uBase: { value: base } },
    vertexShader: `varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix * vec4(position,1.); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float uA, uBase; uniform vec3 uC; varying vec3 vN; varying vec3 vV;
      void main(){ float f = pow(1. - abs(dot(normalize(vN), normalize(vV))), 2.4); float a = (uBase + f) * uA; gl_FragColor = vec4(uC * a, a); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide
  });
  const shellMat = fresnel([1.1, .22, .52], .06);
  const shell = new THREE.Mesh(icoGeo, shellMat);
  const edgeMat = new THREE.LineBasicMaterial({ color: new THREE.Color(1.5, .5, .95), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(icoGeo), edgeMat);
  const coreMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.35, .5, .95), transparent: true, opacity: 0 });
  const inner = new THREE.Mesh(new THREE.OctahedronGeometry(.36, 0), coreMat);
  crystal.add(shell, edges, inner);
  const icoVerts = [];
  { const pa = icoGeo.attributes.position; const seen = new Set();
    for (let i = 0; i < pa.count; i++) { const v = new THREE.Vector3().fromBufferAttribute(pa, i); const key = v.toArray().map(x => x.toFixed(3)).join(','); if (!seen.has(key)) { seen.add(key); icoVerts.push(v); } } }

  /* ---------------- venn: our curiosity x mentor's expertise ---------------- */
  const venn = new THREE.Group(); scene.add(venn);
  const VR = 2.55, VX = 1.75;
  const vennGeo = new THREE.SphereGeometry(VR, 64, 32);
  const vA = new THREE.Mesh(vennGeo, fresnel([1.3, .3, .65], .06)); vA.position.x = -VX;
  const vB = new THREE.Mesh(vennGeo, fresnel([.4, .65, 1.6], .06)); vB.position.x = VX;
  const lensR = Math.sqrt(VR * VR - VX * VX);
  const lensMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.1, .8, 1.2), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
  const lens = new THREE.Mesh(new THREE.TorusGeometry(lensR, .02, 10, 160), lensMat); lens.rotation.y = Math.PI / 2;
  venn.add(vA, vB, lens);

  /* ---------------- connection lines + travelling pulses ---------------- */
  const K = 12, MAXL = 10 + 5 * K;
  const lineGeo = new THREE.BufferGeometry();
  const lPos = new THREE.BufferAttribute(new Float32Array(MAXL * 6), 3).setUsage(THREE.DynamicDrawUsage);
  const lCol = new THREE.BufferAttribute(new Float32Array(MAXL * 6), 3).setUsage(THREE.DynamicDrawUsage);
  const lAlp = new THREE.BufferAttribute(new Float32Array(MAXL * 2), 1).setUsage(THREE.DynamicDrawUsage);
  lineGeo.setAttribute('position', lPos); lineGeo.setAttribute('aColor', lCol); lineGeo.setAttribute('aAlpha', lAlp);
  const lineMat = new THREE.ShaderMaterial({
    vertexShader: `attribute vec3 aColor; attribute float aAlpha; varying vec3 vC; varying float vA; void main(){ vC = aColor; vA = aAlpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }`,
    fragmentShader: `varying vec3 vC; varying float vA; void main(){ gl_FragColor = vec4(vC * vA, vA); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
  });
  const lines = new THREE.LineSegments(lineGeo, lineMat); lines.frustumCulled = false; scene.add(lines);
  const pulses = pointsGeo(MAXL);
  for (let i = 0; i < MAXL; i++) pulses.seed.setX(i, Math.random());
  const pulseMat = glowMaterial(0); glowMats.push(pulseMat);
  const pulsePts = new THREE.Points(pulses.g, pulseMat); pulsePts.frustumCulled = false; scene.add(pulsePts);
  const PAIRS = []; for (let i = 0; i < NM; i++) for (let j = i + 1; j < NM; j++) PAIRS.push([i, j]);

  /* ---------------- post-processing ---------------- */
  const rt = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, samples: renderer.capabilities.isWebGL2 ? 4 : 0 });
  const composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 1.0, .12, .82);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  let useBloom = true;

  /* ---------------- HTML labels ---------------- */
  const L = {}; document.querySelectorAll('[data-lbl]').forEach(el => L[el.dataset.lbl] = el);
  const pv = new THREE.Vector3();
  let W = 1, H = 1;
  function place(el, v, a){
    if (!el) return;
    if (a < .02) { if (el._a !== 0) { el.style.opacity = 0; el._a = 0; } return; }
    pv.copy(v).project(camera);
    if (pv.z > 1 || pv.z < -1) { el.style.opacity = 0; el._a = 0; return; }
    const x = (pv.x * .5 + .5) * W, y = (-pv.y * .5 + .5) * H;
    el.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0) translate(-50%,-50%)`;
    el.style.opacity = a.toFixed(3); el._a = a;
  }

  /* ---------------- sizing ---------------- */
  let shiftX = 0, shiftY = 0, distMul = 1, scatterX = 1;
  function resize(){
    W = innerWidth; H = innerHeight;
    renderer.setPixelRatio(PR); renderer.setSize(W, H, false);
    composer.setPixelRatio(PR); composer.setSize(W, H);
    camera.aspect = W / H;
    if (W > 1100) { shiftX = -.21 * W; shiftY = 0; }
    else if (W > 760) { shiftX = -.16 * W; shiftY = 0; }
    else { shiftX = 0; shiftY = .2 * H; }
    camera.setViewOffset(W, H, shiftX, shiftY, W, H);
    const asp = W / H;
    distMul = asp < 1 ? Math.pow(1 / Math.max(asp, .45), .9) : 1;
    scatterX = asp < 1 ? .55 : 1;
    camera.updateProjectionMatrix();
    const vh = renderer.getDrawingBufferSize(new THREE.Vector2()).y;
    glowMats.forEach(m => m.uniforms.uVH.value = vh);
  }
  addEventListener('resize', resize);
  resize();

  /* ---------------- keyframes per slide (0..5) ---------------- */
  const CAM = [[0, .6, 17.5], [0, .3, 10.8], [0, 1.4, 19.5], [0, 2.6, 14], [0, .4, 11.8], [0, 1.4, 11]];
  const LOOK_Y = [0, 0, 0, -.2, 0, 0];
  const camP = new THREE.Vector3(), look = new THREE.Vector3(), tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();
  const pick = arr => p => kf(arr, p);
  const W_teamLink = pick([0, 1, .12, .8, .3, 1]);
  const W_visit    = pick([0, 0, 1, 0, 0, 0]);
  const W_brain    = pick([0, 0, 0, 1, 0, 0]);
  const W_cloud    = pick([.45, .28, 1, .85, .16, .3]);
  const W_high     = pick([0, 0, 0, 1, 1, 1]);
  const W_crystal  = pick([0, 0, 0, .42, 0, 1.25]);
  const W_venn     = pick([0, 0, 0, 0, 1, 0]);
  const W_label    = pick([0, 1, .9, .9, .55, .9]);
  const W_bloom    = pick([1.1, 1.15, 1.1, 1.15, .8, .85]);
  const W_khanhS2  = pick([1, 1, .8, 1, 1, 1]);
  const W_spin     = pick([.18, .1, .06, .1, .04, .14]);

  /* ---------------- loop ---------------- */
  let pS = deck.p, last = performance.now(), t = reduce ? 12 : 0, raf = 0;
  let mxS = 0, myS = 0, frames = 0, acc = 0, perfStage = 0;
  const near = new Array(NT);
  const order = Array.from({ length: NT }, (_, i) => i);

  function frame(now){
    raf = requestAnimationFrame(frame);
    const dt = Math.min(.05, (now - last) / 1000); last = now;
    if (!reduce) t += dt;
    pS = reduce ? deck.p : pS + (deck.p - pS) * (1 - Math.exp(-dt * 4.2));
    const p = clamp(pS, 0, LAST);
    const [si, ei, sf] = seg(p);

    /* camera */
    mxS += ((deck.mx || 0) - mxS) * .04; myS += ((deck.my || 0) - myS) * .04;
    const [a0, a1] = [CAM[si], CAM[ei]];
    camP.set(a0[0] + (a1[0] - a0[0]) * sf, a0[1] + (a1[1] - a0[1]) * sf, (a0[2] + (a1[2] - a0[2]) * sf) * distMul);
    const yaw = (reduce ? 0 : Math.sin(t * .07) * .22) + (coarse ? 0 : mxS * .16);
    const pitch = coarse ? 0 : myS * .08;
    camP.applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    camP.y += pitch * camP.z;
    camera.position.copy(camP);
    look.set(0, LOOK_Y[si] + (LOOK_Y[ei] - LOOK_Y[si]) * sf, 0);
    camera.lookAt(look);

    /* sky + stars */
    skyMat.uniforms.uTime.value = t;
    skyMat.uniforms.uWarm.value = W_high(p);
    starPts.rotation.y = t * .006; starPts.rotation.x = Math.sin(t * .02) * .05;
    glowMats.forEach(m => m.uniforms.uTime.value = t);

    /* team */
    const kS = W_khanhS2(p);
    TEAM.forEach((m, k) => {
      stagePos(k, si, t, m.tmpA); stagePos(k, ei, t, m.tmpB);
      m.pos.copy(m.tmpA).lerp(m.tmpB, sf);
      m.obj.position.copy(m.pos);
      const sc = (stays(k) ? kS : 1) * (1 + Math.sin(t * 2 + k) * .04);
      m.obj.scale.setScalar(sc);
      m.ring1.rotation.z = t * (.6 + k * .1); m.ring2.rotation.x = t * (.8 - k * .1);
      halo.pos.setXYZ(k, m.pos.x, m.pos.y, m.pos.z);
      halo.size.setX(k, 3.2 * sc);
    });
    halo.pos.needsUpdate = halo.size.needsUpdate = true;

    /* crystal */
    const cs = W_crystal(p);
    crystal.visible = cs > .01;
    crystal.scale.setScalar(Math.max(.001, cs));
    crystal.rotation.set(t * .15, t * .22, 0);
    inner.rotation.set(-t * .6, t * .4, 0);
    const ca = clamp(cs / .9, 0, 1);
    shellMat.uniforms.uA.value = ca * .75; edgeMat.opacity = ca; coreMat.opacity = ca;
    crystal.updateMatrixWorld();

    /* venn */
    const va = W_venn(p);
    venn.visible = va > .01;
    vA.material.uniforms.uA.value = va * .55; vB.material.uniforms.uA.value = va * .55;
    lensMat.opacity = va * (.65 + .35 * Math.sin(t * 3));
    venn.rotation.y = Math.sin(t * .3) * .25;
    venn.scale.setScalar(.85 + .15 * va);

    /* research cloud */
    const cloudA = W_cloud(p), high = W_high(p);
    const rotY = t * .035;
    const cosr = Math.cos(rotY), sinr = Math.sin(rotY);
    for (let j = 0; j < NT; j++) {
      const b = tBase[j];
      const bx = b.x * cosr - b.z * sinr, bz = b.x * sinr + b.z * cosr;
      const o = tPos[j].set(bx, b.y, bz);
      const c = chosen.get(j);
      let alpha = cloudA * (.6 + .4 * topics.seed.getX(j)), size = .3 + .14 * W_visit(p);
      let cr = PALE.r, cg = PALE.g, cb = PALE.b;
      if (c !== undefined) {
        const tgt = (s, out) => {
          if (s < 3) return out.set(bx, b.y, bz);
          if (s === 3) return out.copy(icoVerts[c]).multiplyScalar(.42).add(tmp.set(bx, b.y, bz).multiplyScalar(.55));
          if (s === 4) { const a = c / NC * Math.PI * 2 + t * .25; return out.set(Math.sin(t * .6 + c) * .22, Math.cos(a) * lensR * .62, Math.sin(a) * lensR * .62).applyAxisAngle(new THREE.Vector3(0, 1, 0), venn.rotation.y).multiplyScalar(venn.scale.x); }
          return out.copy(icoVerts[c]).multiplyScalar(1.25).applyEuler(crystal.rotation);
        };
        const A = tgt(si, new THREE.Vector3()), B = tgt(ei, new THREE.Vector3());
        o.copy(A).lerp(B, sf);
        alpha = Math.max(alpha, high * 1.0);
        size = .3 + high * .22;
        cr += (PINK.r - cr) * high; cg += (PINK.g - cg) * high; cb += (PINK.b - cb) * high;
      }
      topics.pos.setXYZ(j, o.x, o.y, o.z);
      topics.col.setXYZ(j, cr, cg, cb);
      topics.alpha.setX(j, alpha);
      topics.size.setX(j, size);
    }
    topics.pos.needsUpdate = topics.col.needsUpdate = topics.alpha.needsUpdate = topics.size.needsUpdate = true;

    /* lines */
    let n = 0;
    const addLine = (ax, ay, az, bx, by, bz, ca, cb, alpha) => {
      if (alpha < .01 || n >= MAXL) return;
      lPos.setXYZ(n * 2, ax, ay, az); lPos.setXYZ(n * 2 + 1, bx, by, bz);
      lCol.setXYZ(n * 2, ca.r, ca.g, ca.b); lCol.setXYZ(n * 2 + 1, cb.r, cb.g, cb.b);
      lAlp.setX(n * 2, alpha); lAlp.setX(n * 2 + 1, alpha * .5);
      const u = (t * .38 + pulses.seed.getX(n)) % 1;
      pulses.pos.setXYZ(n, ax + (bx - ax) * u, ay + (by - ay) * u, az + (bz - az) * u);
      pulses.col.setXYZ(n, (ca.r + cb.r) * .9, (ca.g + cb.g) * .9, (ca.b + cb.b) * .9);
      pulses.alpha.setX(n, alpha * Math.sin(Math.PI * u) * 1.2);
      pulses.size.setX(n, .22);
      n++;
    };
    const tl = W_teamLink(p);
    if (tl > .01) PAIRS.forEach(([i, j]) => { const A = TEAM[i].pos, B = TEAM[j].pos; addLine(A.x, A.y, A.z, B.x, B.y, B.z, TEAM[i].color, TEAM[j].color, tl * .75); });
    const wv = W_visit(p), wb = W_brain(p);
    if (wv + wb > .01) {
      TEAM.forEach((m, k) => {
        const w = (stays(k) ? 0 : wv) + wb;
        if (w < .01) return;
        for (let j = 0; j < NT; j++) near[j] = tPos[j].distanceToSquared(m.pos);
        order.sort((x, y) => near[x] - near[y]);
        for (let r = 0; r < K; r++) {
          const q = tPos[order[r]];
          addLine(m.pos.x, m.pos.y, m.pos.z, q.x, q.y, q.z, m.color, PALE, w * (1 - r / K) * .7);
        }
      });
    }
    lineGeo.setDrawRange(0, n * 2);
    lPos.needsUpdate = lCol.needsUpdate = lAlp.needsUpdate = true;
    pulses.g.setDrawRange(0, n);
    pulses.pos.needsUpdate = pulses.col.needsUpdate = pulses.alpha.needsUpdate = pulses.size.needsUpdate = true;

    /* labels */
    const la = W_label(p);
    TEAM.forEach((m, k) => place(L['t' + k], tmp2.copy(m.pos).add(tmp.set(0, .72, 0)), la * (stays(k) ? 1 - .45 * W_visit(p) : 1) * 1));
    const crisp = a => clamp((a - .45) / .4, 0, 1);
    place(L.cloud, tmp2.set(0, 6.9, 0), crisp(W_visit(p)));
    place(L.curious, tmp2.set(0, 2.4, 0), crisp(W_brain(p)));
    place(L.vennA, tmp2.set(-VX, VR + .45, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), venn.rotation.y), crisp(va));
    place(L.vennB, tmp2.set(VX, VR + .45, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), venn.rotation.y), crisp(va));
    place(L.prop, tmp2.set(0, 2.15, 0), crisp(clamp((p - 4.2) / .8, 0, 1)));

    teamGroup.rotation.y = 0;
    bloom.strength = W_bloom(p);

    if (useBloom) composer.render(); else renderer.render(scene, camera);

    /* adaptive quality for weak projector laptops */
    frames++;
    if (frames > 30 && frames <= 150) acc += dt;
    if (frames === 150) {
      const avg = acc / 120;
      if (avg > .026 && perfStage === 0) {
        perfStage = 1; PR = 1; root.classList.add('lite'); resize(); frames = 0; acc = 0;
      } else if (avg > .034 && perfStage === 1) {
        perfStage = 2; useBloom = false; renderer.toneMapping = THREE.NoToneMapping;
      }
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { cancelAnimationFrame(raf); raf = 0; }
    else if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); }
  });
  renderer.domElement.addEventListener('webglcontextlost', e => { e.preventDefault(); cancelAnimationFrame(raf); raf = 0; root.classList.remove('gl-on'); root.classList.add('no-gl'); });

  raf = requestAnimationFrame(frame);
  requestAnimationFrame(() => root.classList.add('gl-on'));
}

main();
}
catch (err) { root.classList.add('no-gl'); console.warn('3D layer disabled:', err && err.message); }
})();
