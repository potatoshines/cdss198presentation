(function(){
  const root = document.documentElement;
  const slides = Array.from(document.querySelectorAll('.slide'));
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const sceneEnd = document.getElementById('gl').dataset.sceneEnd;
  const deck = window.__deck = { sceneEnd, p:0, active:0, n:slides.length, mx:0, my:0 };

  /* split headings into characters for the 3D flip-in */
  document.querySelectorAll('.split').forEach(el => {
    let i = 0;
    const walk = (node, out) => {
      node.childNodes.forEach(c => {
        if (c.nodeType === 3) {
          c.textContent.split(/(\s+)/).forEach(part => {
            if (!part) return;
            if (/^\s+$/.test(part)) { out.appendChild(document.createTextNode(' ')); return; }
            const w = document.createElement('span'); w.className = 'w';
            for (const ch of part) { const s = document.createElement('span'); s.className = 'ch'; s.textContent = ch; s.style.setProperty('--i', i++); w.appendChild(s); }
            out.appendChild(w);
          });
        } else if (c.nodeType === 1) {
          const clone = c.cloneNode(false); walk(c, clone); out.appendChild(clone);
        }
      });
    };
    const frag = document.createElement('span');
    el.setAttribute('aria-label', el.textContent.replace(/\s+/g,' ').trim());
    walk(el, frag);
    frag.setAttribute('aria-hidden','true');
    el.textContent = ''; el.appendChild(frag);
  });

  /* em inside split: gradient text must sit on each character */
  document.querySelectorAll('.slide:not(.plain) .split em .ch').forEach(ch => {
    ch.style.background = 'linear-gradient(90deg,#ff7aa8,#e5447f)';
    ch.style.webkitBackgroundClip = 'text'; ch.style.backgroundClip = 'text'; ch.style.color = 'transparent';
  });

  /* decode effect for the small labels */
  const GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#%&*+<>/';
  function scramble(el){
    if (reduce) return;
    const final = el.dataset.final || (el.dataset.final = el.textContent);
    const start = performance.now(), dur = 900;
    (function tick(now){
      const k = Math.min(1, (now - start) / dur);
      const reveal = Math.floor(k * final.length);
      let s = '';
      for (let i = 0; i < final.length; i++) {
        const c = final[i];
        s += (i < reveal || c === ' ' || c === '·') ? c : GLYPHS[(Math.random() * GLYPHS.length) | 0];
      }
      el.textContent = s;
      if (k < 1) requestAnimationFrame(tick); else el.textContent = final;
    })(start);
  }

  /* dots + counter */
  const dots = document.querySelector('.dots');
  const pad = n => String(n).padStart(2,'0');
  document.getElementById('ctot').textContent = pad(slides.length);
  slides.forEach((s, i) => {
    const b = document.createElement('button');
    b.type = 'button'; b.dataset.t = s.dataset.title || ('Slide ' + (i+1));
    b.setAttribute('aria-label', 'Go to slide ' + (i+1) + ': ' + b.dataset.t);
    b.addEventListener('click', () => go(i));
    dots.appendChild(b);
  });
  const dotEls = Array.from(dots.children);
  const notes = document.getElementById('notes'), notesText = document.getElementById('notesText');
  const cnum = document.getElementById('cnum');

  function setActive(i){
    deck.active = i;
    dotEls.forEach((d, k) => { d.classList.toggle('on', k === i); if (k === i) d.setAttribute('aria-current','step'); else d.removeAttribute('aria-current'); });
    cnum.textContent = pad(i + 1);
    notesText.textContent = slides[i].dataset.notes || '';
  }

  /* reveal on enter. When the team site plays its entrance transition,
     it marks this frame with data-hold="1" and posts "site:enter" when the
     page is uncovered, so the intro animates in front of the audience. */
  const enter = s => {
    if (s.classList.contains('in')) return;
    s.classList.add('in');
    s.querySelectorAll('[data-scramble]').forEach(scramble);
  };
  let held = false; const waiting = new Set();
  try { held = !!(window.frameElement && window.frameElement.dataset.hold === '1'); } catch (_) {}
  if (held) {
    const release = () => { if (!held) return; held = false; waiting.forEach(enter); waiting.clear(); };
    addEventListener('message', e => { if (e.origin === location.origin && e.data === 'site:enter') release(); });
    setTimeout(release, 4000);
  }
  const io = new IntersectionObserver(entries => {
    entries.forEach(e => {
      if (e.isIntersecting && e.intersectionRatio >= 0.5) {
        const s = e.target;
        if (held) waiting.add(s); else enter(s);
        setActive(slides.indexOf(s));
      }
    });
  }, { threshold:[0, .5, .75] });
  slides.forEach(s => io.observe(s));

  /* continuous scroll progress (0 .. slides-1) for the 3D scene */
  let ticking = false;
  const hint = document.getElementById('hint');
  if (matchMedia('(pointer: coarse)').matches) document.getElementById('hintText').textContent = 'SWIPE UP';
  function measure(){
    ticking = false;
    const y = window.scrollY;
    let i = 0;
    while (i < slides.length - 1 && slides[i+1].offsetTop <= y + 1) i++;
    let f = 0;
    if (i < slides.length - 1) {
      const a = slides[i].offsetTop, b = slides[i+1].offsetTop;
      f = Math.max(0, Math.min(1, (y - a) / Math.max(1, b - a)));
    }
    deck.p = i + f;
    root.classList.toggle('late', deck.p > (sceneEnd ? .7 : 3.5));
    root.style.setProperty('--prog', (deck.p / (slides.length - 1)).toFixed(4));
    if (y > 20) hint.classList.add('gone');
  }
  addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(measure); } }, { passive:true });
  addEventListener('resize', measure);
  measure();

  /* keyboard + presenter clicker */
  let target = 0, lockUntil = 0;
  function go(i){
    target = Math.max(0, Math.min(slides.length - 1, i));
    lockUntil = performance.now() + 450;
    slides[target].scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block:'start' });
  }
  addEventListener('keydown', e => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const k = e.key;
    if (k === 'n' || k === 'N') { notes.classList.toggle('open'); return; }
    const next = ['ArrowDown','ArrowRight','PageDown',' ','Enter'].includes(k);
    const prev = ['ArrowUp','ArrowLeft','PageUp','Backspace'].includes(k);
    if (!next && !prev && k !== 'Home' && k !== 'End') return;
    e.preventDefault();
    if (performance.now() < lockUntil && (next || prev)) { /* allow fast clicks to queue one step */ }
    const base = performance.now() < lockUntil ? target : deck.active;
    if (k === 'Home') go(0); else if (k === 'End') go(slides.length - 1);
    else go(base + (next ? 1 : -1));
  });

  /* pointer: spotlight, parallax input for 3D, card tilt */
  let pmx = 0, pmy = 0, praf = 0;
  addEventListener('pointermove', e => {
    pmx = e.clientX; pmy = e.clientY;
    if (!praf) praf = requestAnimationFrame(() => {
      praf = 0;
      root.style.setProperty('--mx', pmx + 'px'); root.style.setProperty('--my', pmy + 'px');
      deck.mx = (pmx / innerWidth) * 2 - 1; deck.my = (pmy / innerHeight) * 2 - 1;
    });
  }, { passive:true });
  if (!reduce && matchMedia('(hover:hover)').matches) {
    document.querySelectorAll('.tilt').forEach(c => {
      c.addEventListener('pointermove', e => {
        const r = c.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5;
        c.style.transform = `rotateY(${x * 18}deg) rotateX(${-y * 18}deg) translateZ(10px)`;
      });
      c.addEventListener('pointerleave', () => { c.style.transform = ''; });
    });
  }

  /* take keyboard focus so arrow keys / clicker work right after the tab opens */
  addEventListener('load', () => { try { window.focus(); document.body.focus({ preventScroll:true }); } catch (_) {} });
  addEventListener('pointerdown', () => { try { document.body.focus({ preventScroll:true }); } catch (_) {} });

  /* if the 3D layer can't start (offline, old GPU), show the CSS fallback */
  setTimeout(() => { if (!root.classList.contains('gl-on')) root.classList.add('no-gl'); }, 7000);
})();
