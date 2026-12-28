'use strict';
    window.addEventListener('error', function (e) {
      var b = document.getElementById('errBox');
      b.style.display = 'block';
      b.textContent = 'Algo deu errado no jogo: ' + (e.message || 'erro desconhecido');
    });

    /* ============================== AUDIO ============================== */
    var AC = null, masterGain = null;
    function audioInit() {
      if (AC) { if (AC.state === 'suspended') AC.resume(); return; }
      try {
        AC = new (window.AudioContext || window.webkitAudioContext)();
        masterGain = AC.createGain(); masterGain.gain.value = 0.45; masterGain.connect(AC.destination);
      } catch (err) { AC = null; }
    }
    function tone(freqA, freqB, dur, type, vol, when) {
      if (!AC) return;
      var t = AC.currentTime + (when || 0);
      var o = AC.createOscillator(), g = AC.createGain();
      o.type = type || 'square';
      o.frequency.setValueAtTime(freqA, t);
      o.frequency.exponentialRampToValueAtTime(Math.max(20, freqB), t + dur);
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(g); g.connect(masterGain); o.start(t); o.stop(t + dur + 0.02);
    }
    function noiseBurst(dur, vol, cutoff) {
      if (!AC) return;
      var t = AC.currentTime, len = Math.floor(AC.sampleRate * dur);
      var buf = AC.createBuffer(1, len, AC.sampleRate), d = buf.getChannelData(0);
      for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
      var src = AC.createBufferSource(); src.buffer = buf;
      var f = AC.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = cutoff || 1800;
      var g = AC.createGain(); g.gain.value = vol;
      src.connect(f); f.connect(g); g.connect(masterGain); src.start(t);
    }
    function sfxShot(vol) { noiseBurst(0.09, vol || 0.5, 2400); tone(160, 55, 0.09, 'square', (vol || 0.5) * 0.5); }
    function sfxHit() { tone(2100, 1700, 0.045, 'sine', 0.25); }
    function sfxKill() { tone(880, 880, 0.07, 'sine', 0.3); tone(1320, 1320, 0.1, 'sine', 0.3, 0.07); }
    function sfxHurt() { tone(120, 60, 0.16, 'sawtooth', 0.3); }
    function sfxReload() { tone(500, 300, 0.05, 'square', 0.18); tone(700, 420, 0.05, 'square', 0.18, 0.55); tone(900, 500, 0.06, 'square', 0.2, 1.15); }
    function sfxPickup() { tone(660, 990, 0.12, 'sine', 0.28); }
    function sfxEmpty() { tone(1400, 900, 0.04, 'square', 0.15); }
    function sfxJump() { noiseBurst(0.05, 0.08, 700); }

    /* ============================== WORLD CONSTANTS ============================== */
    var BLOCK = 44, STREET = 18, PITCH = BLOCK + STREET, NB = 5;
    var SPAN = NB * BLOCK + (NB + 1) * STREET;      // 328
    var HALF = SPAN / 2;                             // 164
    var WORLD_EDGE = 160;
    function streetCenter(k) { return -HALF + STREET / 2 + k * PITCH; }        // k=0..5
    function blockCenter(i) { return -HALF + STREET + BLOCK / 2 + i * PITCH; } // i=0..4
    var blockRects = [];
    for (var bi = 0; bi < NB; bi++) for (var bj = 0; bj < NB; bj++)
      blockRects.push({ x: blockCenter(bi), z: blockCenter(bj) });

    var cityColliders = [], forestColliders = [];
    var colliders = cityColliders; // {x1,z1,x2,z2,h} — colisões do mapa ativo
    var currentMap = 'city'; // 'city' | 'forest'
    function addCollider(cx, cz, w, d, h) {
      colliders.push({ x1: cx - w / 2, z1: cz - d / 2, x2: cx + w / 2, z2: cz + d / 2, h: h });
    }
    function collideCircle(pos, r) {
      for (var i = 0; i < colliders.length; i++) {
        var c = colliders[i];
        // Quem já está na altura do topo (pulou sobre um carro, pedra, tronco
        // ou telhado) não é empurrado para fora: pode andar por cima dele.
        if (pos.y !== undefined && pos.y >= c.h - 0.02) continue;
        var nx = Math.max(c.x1, Math.min(pos.x, c.x2));
        var nz = Math.max(c.z1, Math.min(pos.z, c.z2));
        var dx = pos.x - nx, dz = pos.z - nz, d2 = dx * dx + dz * dz;
        if (d2 < r * r) {
          if (d2 > 1e-8) { var d = Math.sqrt(d2); pos.x = nx + dx / d * r; pos.z = nz + dz / d * r; }
          else {
            var l = pos.x - c.x1, rr = c.x2 - pos.x, t = pos.z - c.z1, bb = c.z2 - pos.z;
            var m = Math.min(l, rr, t, bb);
            if (m === l) pos.x = c.x1 - r; else if (m === rr) pos.x = c.x2 + r;
            else if (m === t) pos.z = c.z1 - r; else pos.z = c.z2 + r;
          }
        }
      }
      pos.x = Math.max(-WORLD_EDGE, Math.min(WORLD_EDGE, pos.x));
      pos.z = Math.max(-WORLD_EDGE, Math.min(WORLD_EDGE, pos.z));
    }
    // Altura do "chão" sob um ponto: o topo do obstáculo mais alto em que dá
    // para apoiar os pés — pousando vindo de cima, ou subindo um degrau baixo
    // estando no chão (tronco, pedra pequena). Fora de obstáculos, é 0.
    function supportHeight(px, pz, prevFeetY, groundedNow) {
      var best = 0;
      for (var i = 0; i < colliders.length; i++) {
        var c = colliders[i];
        if (c.h <= best) continue;
        var nx = Math.max(c.x1, Math.min(px, c.x2));
        var nz = Math.max(c.z1, Math.min(pz, c.z2));
        var dx = px - nx, dz = pz - nz;
        if (dx * dx + dz * dz > 0.43) continue;
        if (c.h <= prevFeetY + 0.06 || (groundedNow && c.h <= prevFeetY + 1.02)) best = c.h;
      }
      return best;
    }
    // Ray (3D) vs all colliders as boxes y in [0,h]. Returns nearest t or Infinity.
    function rayColliders(ox, oy, oz, dx, dy, dz, maxT) {
      var best = Infinity;
      for (var i = 0; i < colliders.length; i++) {
        var c = colliders[i], t0 = 0, t1 = maxT, ok = true;
        // X slab
        if (Math.abs(dx) < 1e-9) { if (ox < c.x1 || ox > c.x2) ok = false; }
        else { var ta = (c.x1 - ox) / dx, tb = (c.x2 - ox) / dx; if (ta > tb) { var s = ta; ta = tb; tb = s; } t0 = Math.max(t0, ta); t1 = Math.min(t1, tb); if (t0 > t1) ok = false; }
        if (ok) {
          if (Math.abs(dz) < 1e-9) { if (oz < c.z1 || oz > c.z2) ok = false; }
          else { ta = (c.z1 - oz) / dz; tb = (c.z2 - oz) / dz; if (ta > tb) { s = ta; ta = tb; tb = s; } t0 = Math.max(t0, ta); t1 = Math.min(t1, tb); if (t0 > t1) ok = false; }
        }
        if (ok) {
          if (Math.abs(dy) < 1e-9) { if (oy < 0 || oy > c.h) ok = false; }
          else { ta = (0 - oy) / dy; tb = (c.h - oy) / dy; if (ta > tb) { s = ta; ta = tb; tb = s; } t0 = Math.max(t0, ta); t1 = Math.min(t1, tb); if (t0 > t1) ok = false; }
        }
        if (ok && t0 < best) best = t0;
      }
      return best;
    }
    // Line of sight at eye height between two ground points (buildings taller than 2 block it)
    var _losC = [];
    function hasLOS(ax, az, bx, bz) {
      var dx = bx - ax, dz = bz - az, dist = Math.sqrt(dx * dx + dz * dz);
      if (dist < 0.01) return true;
      dx /= dist; dz /= dist;
      for (var i = 0; i < colliders.length; i++) {
        var c = colliders[i];
        if (c.h < 2) continue;
        var t0 = 0, t1 = dist, ok = true;
        if (Math.abs(dx) < 1e-9) { if (ax < c.x1 || ax > c.x2) ok = false; }
        else { var ta = (c.x1 - ax) / dx, tb = (c.x2 - ax) / dx; if (ta > tb) { var s = ta; ta = tb; tb = s; } t0 = Math.max(t0, ta); t1 = Math.min(t1, tb); if (t0 > t1) ok = false; }
        if (ok) {
          if (Math.abs(dz) < 1e-9) { if (az < c.z1 || az > c.z2) ok = false; }
          else { ta = (c.z1 - az) / dz; tb = (c.z2 - az) / dz; if (ta > tb) { s = ta; ta = tb; tb = s; } t0 = Math.max(t0, ta); t1 = Math.min(t1, tb); if (t0 > t1) ok = false; }
        }
        if (ok && t1 > 0.5 && t0 < dist - 0.5) return false;
      }
      return true;
    }
    function pointFree(x, z, pad) {
      for (var i = 0; i < colliders.length; i++) {
        var c = colliders[i];
        if (x > c.x1 - pad && x < c.x2 + pad && z > c.z1 - pad && z < c.z2 + pad) return false;
      }
      return true;
    }
    function randomForestPoint(minPlayerDist) {
      for (var tries = 0; tries < 40; tries++) {
        var x = -152 + Math.random() * 304;
        var z = -152 + Math.random() * 304;
        if (!pointFree(x, z, 2.2)) continue;
        if (minPlayerDist && player) {
          var dx = x - player.pos.x, dz = z - player.pos.z;
          if (dx * dx + dz * dz < minPlayerDist * minPlayerDist) continue;
        }
        return { x: x, z: z };
      }
      return { x: 0, z: 34 }; // clareira/trilha central: sempre livre
    }
    function mapSpawnPoint() {
      return currentMap === 'forest' ? { x: 0, z: 34 } : { x: 0, z: streetCenter(5) - 4 };
    }
    function randomStreetPoint(minPlayerDist) {
      if (currentMap === 'forest') return randomForestPoint(minPlayerDist);
      for (var tries = 0; tries < 30; tries++) {
        var alongX = Math.random() < 0.5;
        var s = streetCenter(Math.floor(Math.random() * 6));
        var t = -HALF + 10 + Math.random() * (SPAN - 20);
        var p = alongX ? { x: t, z: s } : { x: s, z: t };
        if (minPlayerDist && player) {
          var dx = p.x - player.pos.x, dz = p.z - player.pos.z;
          if (dx * dx + dz * dz < minPlayerDist * minPlayerDist) continue;
        }
        return p;
      }
      return { x: 0, z: streetCenter(3) };
    }

    /* ============================== THREE SETUP ============================== */
    var REDUCED = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.28;
    document.getElementById('game').appendChild(renderer.domElement);

    var scene = new THREE.Scene();
    scene.background = new THREE.Color(0x46506e);
    scene.fog = new THREE.Fog(0x3d3a4d, 55, 320);

    var camera = new THREE.PerspectiveCamera(74, window.innerWidth / window.innerHeight, 0.1, 900);
    camera.rotation.order = 'YXZ';
    scene.add(camera);

    var hemi = new THREE.HemisphereLight(0xaebfe8, 0x55483a, 1.15);
    scene.add(hemi);
    scene.add(new THREE.AmbientLight(0x93a5cc, 0.4));
    var sun = new THREE.DirectionalLight(0xffb37a, 2.3);
    sun.position.set(150, 110, -90);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -180; sun.shadow.camera.right = 180;
    sun.shadow.camera.top = 180; sun.shadow.camera.bottom = -180;
    sun.shadow.camera.far = 600; sun.shadow.bias = -0.0006;
    scene.add(sun);
    var fill = new THREE.DirectionalLight(0x7d94c9, 0.5);
    fill.position.set(-80, 120, 100);
    scene.add(fill);

    window.addEventListener('resize', function () {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
    });

    var _cityMark = scene.children.length; // tudo que entrar na cena a partir daqui é do mapa da cidade
    /* ============================== CITY BUILD ============================== */
    function facadeTexture(base, litRatio) {
      var cv = document.createElement('canvas'); cv.width = 128; cv.height = 256;
      var g = cv.getContext('2d');
      g.fillStyle = base; g.fillRect(0, 0, 128, 256);
      for (var y = 10; y < 240; y += 22) {
        for (var x = 10; x < 112; x += 24) {
          var lit = Math.random() < litRatio;
          g.fillStyle = lit ? (Math.random() < 0.5 ? '#ffd98a' : '#ffeec2') : '#1d222e';
          g.fillRect(x, y, 14, 12);
          if (lit && Math.random() < 0.3) { g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(x, y + 8, 14, 4); }
        }
      }
      var tx = new THREE.CanvasTexture(cv);
      tx.colorSpace = THREE.SRGBColorSpace;
      return tx;
    }
    var facadeBases = ['#6b4a3f', '#7a7f88', '#5a6a7d', '#8a7a5f', '#4c5158', '#746a80'];
    var facadeMats = facadeBases.map(function (b, i) {
      return new THREE.MeshStandardMaterial({ map: facadeTexture(b, 0.34), roughness: 0.9, metalness: 0.02 });
    });
    var roofMat = new THREE.MeshStandardMaterial({ color: 0x2b2e35, roughness: 1 });
    var sideMat = new THREE.MeshStandardMaterial({ color: 0x596069, roughness: 1 });
    var asphaltMat = new THREE.MeshStandardMaterial({ color: 0x2e3138, roughness: 1 });
    var curbMat = new THREE.MeshStandardMaterial({ color: 0x494f58, roughness: 1 });

    // Ground (asphalt everywhere; blocks sit on sidewalks)
    var ground = new THREE.Mesh(new THREE.PlaneGeometry(560, 560), asphaltMat);
    ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true;
    scene.add(ground);
    // Outer apron ring fading into fog
    var apron = new THREE.Mesh(new THREE.PlaneGeometry(1600, 1600),
      new THREE.MeshStandardMaterial({ color: 0x272b33, roughness: 1 }));
    apron.rotation.x = -Math.PI / 2; apron.position.y = -0.05;
    scene.add(apron);

    // Sidewalk slabs per block
    var slabGeo = new THREE.BoxGeometry(BLOCK + 2, 0.24, BLOCK + 2);
    blockRects.forEach(function (b) {
      var m = new THREE.Mesh(slabGeo, sideMat);
      m.position.set(b.x, 0.12, b.z); m.receiveShadow = true;
      scene.add(m);
    });

    // Buildings: 1-4 per block in a 2x2 arrangement
    var rng = (function () { var s = 1234567; return function () { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; }; })();
    blockRects.forEach(function (b, idx) {
      var central = Math.abs(b.x) < 70 && Math.abs(b.z) < 70;
      var quads = [[-10.5, -10.5], [10.5, -10.5], [-10.5, 10.5], [10.5, 10.5]];
      var count = idx % 7 === 3 ? 1 : 4;
      for (var q = 0; q < count; q++) {
        var big = count === 1;
        var w = big ? 30 + rng() * 6 : 15 + rng() * 5;
        var d = big ? 30 + rng() * 6 : 15 + rng() * 5;
        var h = central ? 34 + rng() * 42 : 16 + rng() * 34;
        var cx = b.x + (big ? 0 : quads[q][0] + (rng() - 0.5) * 2);
        var cz = b.z + (big ? 0 : quads[q][1] + (rng() - 0.5) * 2);
        var mat = facadeMats[Math.floor(rng() * facadeMats.length)];
        var mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d),
          [mat, mat, roofMat, roofMat, mat, mat]);
        mesh.position.set(cx, h / 2 + 0.2, cz);
        mesh.castShadow = true; mesh.receiveShadow = true;
        scene.add(mesh);
        addCollider(cx, cz, w, d, h + 0.2);
        // Rooftop box (AC unit) for silhouette variety on some buildings
        if (rng() < 0.45) {
          var ac = new THREE.Mesh(new THREE.BoxGeometry(3.5, 1.6, 3),
            new THREE.MeshStandardMaterial({ color: 0x3a3f47, roughness: 1 }));
          ac.position.set(cx + (rng() - 0.5) * w * 0.4, h + 1.0, cz + (rng() - 0.5) * d * 0.4);
          ac.castShadow = true;
          scene.add(ac);
        }
      }
    });

    // Distant skyline silhouettes (outside playable area)
    var skyMat = new THREE.MeshStandardMaterial({ color: 0x232a3d, roughness: 1 });
    for (var si = 0; si < 42; si++) {
      var ang = (si / 42) * Math.PI * 2 + rng() * 0.12;
      var rad = 225 + rng() * 70;
      var sw = 26 + rng() * 30, sh = 55 + rng() * 85;
      var sm = new THREE.Mesh(new THREE.BoxGeometry(sw, sh, sw), skyMat);
      sm.position.set(Math.cos(ang) * rad, sh / 2 - 2, Math.sin(ang) * rad);
      sm.rotation.y = rng() * Math.PI;
      scene.add(sm);
    }

    // Road centre dashes (instanced)
    (function dashes() {
      var geo = new THREE.PlaneGeometry(3.2, 0.4);
      var mat = new THREE.MeshBasicMaterial({ color: 0xd8d4b8 });
      var mats4 = [];
      var dummy = new THREE.Object3D();
      var list = [];
      for (var k = 0; k <= 5; k++) {
        for (var t = -HALF + 8; t < HALF - 4; t += 11) {
          list.push({ x: t, z: streetCenter(k), rot: 0 });
          list.push({ x: streetCenter(k), z: t, rot: Math.PI / 2 });
        }
      }
      var inst = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach(function (p, i) {
        dummy.position.set(p.x, 0.03, p.z);
        dummy.rotation.set(-Math.PI / 2, 0, p.rot);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      });
      inst.instanceMatrix.needsUpdate = true;
      scene.add(inst);
    })();

    // Street lamps at intersections (instanced pole + emissive head + glow sprite)
    (function lamps() {
      var poleGeo = new THREE.CylinderGeometry(0.09, 0.12, 5.4, 6);
      var poleMat = new THREE.MeshStandardMaterial({ color: 0x30343c, roughness: 0.7, metalness: 0.5 });
      var headGeo = new THREE.BoxGeometry(0.55, 0.18, 0.3);
      var headMat = new THREE.MeshStandardMaterial({ color: 0x554a33, emissive: 0xffc46b, emissiveIntensity: 2.2 });
      var spots = [];
      for (var i = 0; i <= 5; i++) for (var j = 0; j <= 5; j++)
        spots.push({ x: streetCenter(i) + 7.6, z: streetCenter(j) + 7.6 });
      var poles = new THREE.InstancedMesh(poleGeo, poleMat, spots.length);
      var heads = new THREE.InstancedMesh(headGeo, headMat, spots.length);
      var dummy = new THREE.Object3D();
      spots.forEach(function (p, n) {
        dummy.rotation.set(0, 0, 0);
        dummy.position.set(p.x, 2.7, p.z); dummy.updateMatrix();
        poles.setMatrixAt(n, dummy.matrix);
        dummy.position.set(p.x, 5.45, p.z); dummy.updateMatrix();
        heads.setMatrixAt(n, dummy.matrix);
      });
      poles.instanceMatrix.needsUpdate = true; heads.instanceMatrix.needsUpdate = true;
      scene.add(poles); scene.add(heads);
    })();

    // Trees on block corners (instanced)
    (function trees() {
      var trunkGeo = new THREE.CylinderGeometry(0.16, 0.22, 1.8, 6);
      var trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3826, roughness: 1 });
      var folGeo = new THREE.IcosahedronGeometry(1.7, 1);
      var folMat = new THREE.MeshStandardMaterial({ color: 0x39543a, roughness: 1, flatShading: true });
      var spots = [];
      blockRects.forEach(function (b) {
        [[-19, -19], [19, -19], [-19, 19], [19, 19]].forEach(function (o) {
          if (rng() < 0.55) spots.push({ x: b.x + o[0], z: b.z + o[1], s: 0.8 + rng() * 0.5 });
        });
      });
      var trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, spots.length);
      var fols = new THREE.InstancedMesh(folGeo, folMat, spots.length);
      var dummy = new THREE.Object3D();
      spots.forEach(function (p, n) {
        dummy.rotation.set(0, rng() * 3, 0);
        dummy.position.set(p.x, 0.9, p.z); dummy.scale.setScalar(p.s); dummy.updateMatrix();
        trunks.setMatrixAt(n, dummy.matrix);
        dummy.position.set(p.x, 1.8 + 1.3 * p.s, p.z); dummy.updateMatrix();
        fols.setMatrixAt(n, dummy.matrix);
      });
      trunks.instanceMatrix.needsUpdate = true; fols.instanceMatrix.needsUpdate = true;
      fols.castShadow = true;
      scene.add(trunks); scene.add(fols);
    })();

    // Parked cars
    var carColors = [0xb03a30, 0x2e5f8a, 0xc0c4cc, 0x33383f, 0x8a6d2e, 0x3f7a52, 0x704a8a, 0xd8d8d8];
    function makeCar(color) {
      var g = new THREE.Group();
      var paint = new THREE.MeshStandardMaterial({ color: color, roughness: 0.35, metalness: 0.6 });
      var body = new THREE.Mesh(new THREE.BoxGeometry(4.3, 0.62, 1.85), paint);
      body.position.y = 0.55; body.castShadow = true; g.add(body);
      var cab = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.55, 1.7),
        new THREE.MeshStandardMaterial({ color: 0x1c2129, roughness: 0.15, metalness: 0.4 }));
      cab.position.set(-0.15, 1.12, 0); cab.castShadow = true; g.add(cab);
      var wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 10);
      var wheelMat = new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.9 });
      [[1.45, 0.95], [1.45, -0.95], [-1.45, 0.95], [-1.45, -0.95]].forEach(function (w) {
        var wh = new THREE.Mesh(wheelGeo, wheelMat);
        wh.rotation.x = Math.PI / 2; wh.position.set(w[0], 0.34, w[1]); g.add(wh);
      });
      var lightGeo = new THREE.BoxGeometry(0.08, 0.14, 0.4);
      var hl = new THREE.MeshStandardMaterial({ color: 0x443c22, emissive: 0xffdf9e, emissiveIntensity: 1.4 });
      [0.6, -0.6].forEach(function (z) {
        var l = new THREE.Mesh(lightGeo, hl); l.position.set(2.17, 0.62, z); g.add(l);
      });
      return g;
    }
    (function parkCars() {
      var placed = 0, guard = 0;
      while (placed < 26 && guard++ < 300) {
        var alongX = rng() < 0.5;
        var s = streetCenter(Math.floor(rng() * 6));
        var t = -HALF + 16 + rng() * (SPAN - 32);
        var side = rng() < 0.5 ? 6.9 : -6.9;
        var cx = alongX ? t : s + side, cz = alongX ? s + side : t;
        var ok = true;
        for (var i = 0; i < colliders.length; i++) {
          var c = colliders[i];
          if (cx > c.x1 - 4 && cx < c.x2 + 4 && cz > c.z1 - 4 && cz < c.z2 + 4) { ok = false; break; }
        }
        if (!ok) continue;
        var car = makeCar(carColors[Math.floor(rng() * carColors.length)]);
        car.position.set(cx, 0, cz);
        car.rotation.y = alongX ? 0 : Math.PI / 2;
        scene.add(car);
        if (alongX) addCollider(cx, cz, 4.5, 2.0, 1.35); else addCollider(cx, cz, 2.0, 4.5, 1.35);
        placed++;
      }
    })();

    // Tudo que foi criado acima pertence ao mapa da cidade: junta num grupo
    // só, para esconder/mostrar ao trocar de mapa.
    var _cityKids = scene.children.slice(_cityMark);
    var cityGroup = new THREE.Group();
    scene.add(cityGroup);
    _cityKids.forEach(function (o) { cityGroup.add(o); });

    /* ============================== MAPA FLORESTA ============================== */
    var forestGroup = new THREE.Group();
    forestGroup.visible = false;
    scene.add(forestGroup);
    var forestData = {
      trees: [], rocks: [],  flower: [],
      cabins: [
        { x: -72, z: -58, rot: 0.4 }, { x: 64, z: -80, rot: -0.3 }, { x: -60, z: 68, rot: 0.9 },
        { x: 80, z: 44, rot: -0.8 }, { x: -14, z: -108, rot: 0.1 }
      ],
      pond: { x: 88, z: 88, r: 19 },
      tower: { x: 30, z: -30 }
    };
    colliders = forestColliders; // durante a construção, as colisões vão para a lista da floresta
    (function buildForest() {
      var frng = (function () { var s = 987654321; return function () { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; }; })();
      // Chão de grama + anel externo
      var grass = new THREE.Mesh(new THREE.PlaneGeometry(560, 560),
        new THREE.MeshStandardMaterial({ color: 0x3d5c26, roughness: 1 }));
      grass.rotation.x = -Math.PI / 2; grass.receiveShadow = true; forestGroup.add(grass);
      var fApron = new THREE.Mesh(new THREE.PlaneGeometry(1600, 1600),
        new THREE.MeshStandardMaterial({ color: 0x2c4420, roughness: 1 }));
      fApron.rotation.x = -Math.PI / 2; fApron.position.y = -0.05; forestGroup.add(fApron);
      // Manchas de grama mais escura para dar textura ao chão
      var patchMat = new THREE.MeshStandardMaterial({ color: 0x33511f, roughness: 1 });
      for (var pi2 = 0; pi2 < 16; pi2++) {
        var patch = new THREE.Mesh(new THREE.CircleGeometry(6 + frng() * 9, 18), patchMat);
        patch.rotation.x = -Math.PI / 2;
        patch.position.set(-150 + frng() * 300, 0.015, -150 + frng() * 300);
        patch.receiveShadow = true; forestGroup.add(patch);
      }
      // Trilhas de terra em cruz + clareira central
      var dirtMat = new THREE.MeshStandardMaterial({ color: 0x77603c, roughness: 1 });
      var pathV = new THREE.Mesh(new THREE.PlaneGeometry(11, SPAN + 30), dirtMat);
      pathV.rotation.x = -Math.PI / 2; pathV.position.y = 0.03; pathV.receiveShadow = true; forestGroup.add(pathV);
      var pathH = new THREE.Mesh(new THREE.PlaneGeometry(SPAN + 30, 11), dirtMat);
      pathH.rotation.x = -Math.PI / 2; pathH.position.y = 0.03; pathH.receiveShadow = true; forestGroup.add(pathH);
      var clearing = new THREE.Mesh(new THREE.CircleGeometry(24, 36),
        new THREE.MeshStandardMaterial({ color: 0x86713f, roughness: 1 }));
      clearing.rotation.x = -Math.PI / 2; clearing.position.y = 0.045; clearing.receiveShadow = true; forestGroup.add(clearing);
      // Lago no sudeste, com margem de areia
      var pondEdge = new THREE.Mesh(new THREE.RingGeometry(forestData.pond.r - 0.5, forestData.pond.r + 2.6, 36),
        new THREE.MeshStandardMaterial({ color: 0x9a8a5e, roughness: 1 }));
      pondEdge.rotation.x = -Math.PI / 2; pondEdge.position.set(forestData.pond.x, 0.04, forestData.pond.z);
      pondEdge.receiveShadow = true; forestGroup.add(pondEdge);
      var pond = new THREE.Mesh(new THREE.CircleGeometry(forestData.pond.r, 36),
        new THREE.MeshStandardMaterial({ color: 0x2e6da8, roughness: 0.25, metalness: 0.1 }));
      pond.rotation.x = -Math.PI / 2; pond.position.set(forestData.pond.x, 0.05, forestData.pond.z);
      forestGroup.add(pond);

      function forestFree(x, z, pad) {
        if (Math.abs(x) > 156 || Math.abs(z) > 156) return false;
        if (Math.sqrt(x * x + z * z) < 27) return false; // clareira central
        if (Math.abs(x) < 8.5 || Math.abs(z) < 8.5) return false; // trilhas
        var pdx = x - forestData.pond.x, pdz = z - forestData.pond.z;
        if (pdx * pdx + pdz * pdz < 27 * 27) return false; // lago + margem
        for (var i = 0; i < forestData.cabins.length; i++) {
          var c = forestData.cabins[i];
          if (Math.abs(x - c.x) < 9 + pad && Math.abs(z - c.z) < 9 + pad) return false;
        }
        var tdx = x - forestData.tower.x, tdz = z - forestData.tower.z;
        if (tdx * tdx + tdz * tdz < 42) return false; // torre de vigia
        return true;
      }

      // Árvores: pinheiros (cone) e frondosas (esfera), com tronco e colisão
      var treePos = [], tGuard = 0;
      while (treePos.length < 175 && tGuard++ < 4000) {
        var tx = -156 + frng() * 312, tz = -156 + frng() * 312;
        if (!forestFree(tx, tz, 0)) continue;
        var okT = true;
        for (var ti = 0; ti < treePos.length; ti++) {
          var ddx = treePos[ti].x - tx, ddz = treePos[ti].z - tz;
          if (ddx * ddx + ddz * ddz < 22) { okT = false; break; }
        }
        if (okT) treePos.push({ x: tx, z: tz, s: 0.85 + frng() * 0.75, pine: frng() < 0.55, rot: frng() * 3 });
      }
      forestData.trees = treePos;
      var pines = treePos.filter(function (t) { return t.pine; });
      var leafs = treePos.filter(function (t) { return !t.pine; });
      var trunkI = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.18, 0.28, 2.2, 6),
        new THREE.MeshStandardMaterial({ color: 0x4a3826, roughness: 1 }), treePos.length);
      var pineI = new THREE.InstancedMesh(new THREE.ConeGeometry(1.9, 5.6, 8),
        new THREE.MeshStandardMaterial({ color: 0x2c5226, roughness: 1, flatShading: true }), Math.max(1, pines.length));
      var leafI = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(2.1, 1),
        new THREE.MeshStandardMaterial({ color: 0x47702e, roughness: 1, flatShading: true }), Math.max(1, leafs.length));
      var dummy = new THREE.Object3D();
      treePos.forEach(function (t) { addCollider(t.x, t.z, 1.1, 1.1, (t.pine ? 7.6 : 6.4) * t.s); });
      treePos.forEach(function (t, n) {
        dummy.rotation.set(0, t.rot, 0);
        dummy.position.set(t.x, 1.1 * t.s, t.z); dummy.scale.setScalar(t.s); dummy.updateMatrix();
        trunkI.setMatrixAt(n, dummy.matrix);
      });
      pines.forEach(function (t, n) {
        dummy.rotation.set(0, t.rot, 0);
        dummy.position.set(t.x, 4.8 * t.s, t.z); dummy.scale.setScalar(t.s); dummy.updateMatrix();
        pineI.setMatrixAt(n, dummy.matrix);
      });
      leafs.forEach(function (t, n) {
        dummy.rotation.set(0, t.rot, 0);
        dummy.position.set(t.x, 3.9 * t.s, t.z); dummy.scale.setScalar(t.s); dummy.updateMatrix();
        leafI.setMatrixAt(n, dummy.matrix);
      });
      trunkI.instanceMatrix.needsUpdate = true;
      pineI.instanceMatrix.needsUpdate = true; pineI.castShadow = true;
      leafI.instanceMatrix.needsUpdate = true; leafI.castShadow = true;
      forestGroup.add(trunkI); forestGroup.add(pineI); forestGroup.add(leafI);

      // Pedras: cobertura baixa e alta espalhada pela mata
      var rockMat = new THREE.MeshStandardMaterial({ color: 0x7d838a, roughness: 1, flatShading: true });
      var rockGeo = new THREE.DodecahedronGeometry(1.15, 0);
      var rGuard = 0;
      while (forestData.rocks.length < 26 && rGuard++ < 900) {
        var rx2 = -152 + frng() * 304, rz2 = -152 + frng() * 304;
        if (!forestFree(rx2, rz2, 2)) continue;
        var rs = 0.7 + frng() * 1.5;
        var rock = new THREE.Mesh(rockGeo, rockMat);
        rock.position.set(rx2, 0.5 * rs, rz2);
        rock.rotation.set(frng() * 3, frng() * 3, frng() * 3);
        rock.scale.set(rs, rs * 0.75, rs);
        rock.castShadow = true; rock.receiveShadow = true;
        forestGroup.add(rock);
        addCollider(rx2, rz2, 2 * rs, 2 * rs, 1.3 * rs);
        forestData.rocks.push({ x: rx2, z: rz2, s: rs });
      }

      // Cabanas de madeira com telhado, porta e janelas acesas
      forestData.cabins.forEach(function (c) {
        var g = new THREE.Group();
        var walls = new THREE.Mesh(new THREE.BoxGeometry(7, 3.1, 6),
          new THREE.MeshStandardMaterial({ color: 0x7a5a34, roughness: 0.95 }));
        walls.position.y = 1.55; walls.castShadow = true; walls.receiveShadow = true; g.add(walls);
        var roof = new THREE.Mesh(new THREE.ConeGeometry(5.6, 2.3, 4),
          new THREE.MeshStandardMaterial({ color: 0x4e3421, roughness: 1, flatShading: true }));
        roof.position.y = 4.2; roof.rotation.y = Math.PI / 4; roof.scale.set(1.15, 1, 0.95);
        roof.castShadow = true; g.add(roof);
        var door = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2, 0.1),
          new THREE.MeshStandardMaterial({ color: 0x2e2015, roughness: 1 }));
        door.position.set(0, 1, 3.03); g.add(door);
        var winMat = new THREE.MeshStandardMaterial({ color: 0x554a33, emissive: 0xffc46b, emissiveIntensity: 1.6 });
        [-2, 2].forEach(function (wx) {
          var win = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.8, 0.1), winMat);
          win.position.set(wx, 1.7, 3.03); g.add(win);
        });
        g.position.set(c.x, 0, c.z); g.rotation.y = c.rot;
        forestGroup.add(g);
        addCollider(c.x, c.z, 7.4, 6.4, 3.1);
      });

      // Torre de vigia perto da clareira
      (function tower() {
        var t = forestData.tower, g = new THREE.Group();
        var woodMat = new THREE.MeshStandardMaterial({ color: 0x6b4e2c, roughness: 1 });
        [[-1.6, -1.6], [1.6, -1.6], [-1.6, 1.6], [1.6, 1.6]].forEach(function (o) {
          var leg = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 5, 6), woodMat);
          leg.position.set(o[0], 2.5, o[1]); leg.castShadow = true; g.add(leg);
        });
        var plat = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.3, 4.6), woodMat);
        plat.position.y = 5; plat.castShadow = true; g.add(plat);
        var rail = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.7, 0.12), woodMat);
        rail.position.set(0, 5.7, -2.24); g.add(rail);
        var rail2 = rail.clone(); rail2.position.z = 2.24; g.add(rail2);
        var troof = new THREE.Mesh(new THREE.ConeGeometry(3.9, 1.7, 4),
          new THREE.MeshStandardMaterial({ color: 0x4e3421, roughness: 1, flatShading: true }));
        troof.position.y = 7.4; troof.rotation.y = Math.PI / 4; troof.castShadow = true; g.add(troof);
        g.position.set(t.x, 0, t.z);
        forestGroup.add(g);
        addCollider(t.x, t.z, 4.4, 4.4, 5);
      })();

      // Troncos caídos: cobertura baixa nas trilhas e na mata
      var logMat = new THREE.MeshStandardMaterial({ color: 0x5d4630, roughness: 1 });
      for (var li = 0; li < 10; li++) {
        var lx = -140 + frng() * 280, lz = -140 + frng() * 280, lGuard = 0;
        while (!forestFree(lx, lz, 1) && lGuard++ < 40) { lx = -140 + frng() * 280; lz = -140 + frng() * 280; }
        var alongX = frng() < 0.5, llen = 4 + frng() * 2;
        var log = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, llen, 8), logMat);
        log.rotation.z = Math.PI / 2;
        if (!alongX) log.rotation.y = Math.PI / 2;
        log.position.set(lx, 0.45, lz); log.castShadow = true;
        forestGroup.add(log);
        if (alongX) addCollider(lx, lz, llen, 0.95, 0.9); else addCollider(lx, lz, 0.95, llen, 0.9);
      }

      // Arbustos decorativos (sem colisão)
      var bushI = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1),
        new THREE.MeshStandardMaterial({ color: 0x557d33, roughness: 1, flatShading: true }), 46);
      for (var bu = 0; bu < 46; bu++) {
        dummy.rotation.set(0, frng() * 3, 0);
        dummy.position.set(-155 + frng() * 310, 0.45, -155 + frng() * 310);
        dummy.scale.set(0.7 + frng() * 0.9, 0.5 + frng() * 0.4, 0.7 + frng() * 0.9);
        dummy.updateMatrix();
        bushI.setMatrixAt(bu, dummy.matrix);
      }
      bushI.instanceMatrix.needsUpdate = true;
      forestGroup.add(bushI);

      // Pinheiros gigantes ao redor, fora da área jogável (silhueta da mata)
      var farMat = new THREE.MeshStandardMaterial({ color: 0x24381f, roughness: 1 });
      for (var fi = 0; fi < 46; fi++) {
        var ang = (fi / 46) * Math.PI * 2 + frng() * 0.12;
        var rad = 228 + frng() * 65;
        var fh = 26 + frng() * 16;
        var far = new THREE.Mesh(new THREE.ConeGeometry(9 + frng() * 5, fh, 7), farMat);
        far.position.set(Math.cos(ang) * rad, fh / 2 - 1, Math.sin(ang) * rad);
        forestGroup.add(far);
      }
    })();
    colliders = cityColliders; // construção terminada: o mapa ativo volta a ser a cidade

    /* ============================== PICKUPS ============================== */
    function crossTexture() {
      var cv = document.createElement('canvas'); cv.width = cv.height = 64;
      var g = cv.getContext('2d');
      g.fillStyle = '#e8e8e8'; g.fillRect(0, 0, 64, 64);
      g.fillStyle = '#d42a20'; g.fillRect(26, 12, 12, 40); g.fillRect(12, 26, 40, 12);
      var t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
    }
    var pickups = [];
    function makePickup(kind, x, z) {
      var grp = new THREE.Group();
      var mesh;
      if (kind === 'health') {
        mesh = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.55, 0.85),
          new THREE.MeshStandardMaterial({ map: crossTexture(), roughness: 0.5 }));
      } else {
        mesh = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.5, 0.6),
          new THREE.MeshStandardMaterial({ color: 0x5a6238, roughness: 0.6, metalness: 0.2 }));
        var lid = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.12, 0.64),
          new THREE.MeshStandardMaterial({ color: 0x454c2a, roughness: 0.6 }));
        lid.position.y = 0.3; grp.add(lid);
      }
      mesh.castShadow = true; grp.add(mesh);
      var ring = new THREE.Mesh(new THREE.RingGeometry(0.85, 1.05, 24),
        new THREE.MeshBasicMaterial({ color: kind === 'health' ? 0x57e389 : 0xffb020, transparent: true, opacity: 0.65, side: THREE.DoubleSide }));
      ring.rotation.x = -Math.PI / 2; ring.position.y = -0.55; grp.add(ring);
      grp.position.set(x, 1.0, z);
      scene.add(grp);
      var pk = { kind: kind, grp: grp, x: x, z: z, active: true, timer: 0, spin: Math.random() * 6 };
      pickups.push(pk); return pk;
    }
    var PICKUP_SPOTS = {
      city: (function () {
        var spots = [];
        for (var i = 0; i <= 5; i++) for (var j = 0; j <= 5; j++)
          spots.push({ x: streetCenter(i), z: streetCenter(j) });
        for (var n = spots.length - 1; n > 0; n--) { var m = Math.floor(Math.random() * (n + 1)); var tmp = spots[n]; spots[n] = spots[m]; spots[m] = tmp; }
        return spots.slice(0, 12).map(function (s) { return { x: s.x + 3.5, z: s.z + 3.5 }; });
      })(),
      forest: [
        { x: 0, z: 0 }, { x: 0, z: -60 }, { x: 0, z: 60 }, { x: -60, z: 0 }, { x: 60, z: 0 },
        { x: -72, z: -46 }, { x: 64, z: -68 }, { x: -48, z: 68 }, { x: 68, z: 32 },
        { x: 38, z: -30 }, { x: -30, z: 34 }, { x: 62, z: 62 }
      ]
    };
    (function placePickups() {
      for (var k = 0; k < 12; k++)
        makePickup(k % 2 === 0 ? 'health' : 'ammo', PICKUP_SPOTS.city[k].x, PICKUP_SPOTS.city[k].z);
    })();
    function layoutPickups() {
      var arr = PICKUP_SPOTS[currentMap];
      pickups.forEach(function (pk, i) {
        var s = arr[i % arr.length];
        pk.x = s.x; pk.z = s.z;
        pk.grp.position.set(s.x, 1.0, s.z);
        pk.active = true; pk.timer = 0; pk.grp.visible = true;
      });
    }

    /* ============================== MAPAS: SELEÇÃO E AMBIENTE ============================== */
    var MAP_INFO = {
      city: {
        name: 'Cidade', full: 'MAPA DA CIDADE',
        fullDesc: 'Você é a seta branca. Pontos verdes são vida, âmbar é munição e pontos vermelhos são inimigos que atiraram há pouco. Pressione <b>M</b> para fechar.',
        zones: [['Noroeste', 'Bairro Alto'], ['Nordeste', 'Distrito Norte'], ['Centro', 'Setor Central'], ['Sudoeste', 'Zona Sul'], ['Sudeste', 'Porto Leste']]
      },
      forest: {
        name: 'Floresta', full: 'MAPA DA FLORESTA',
        fullDesc: 'Você é a seta branca. Os pontos verde-escuros são as árvores, os marrons são as cabanas e o círculo azul é o lago. Pontos verdes são vida, âmbar é munição e vermelhos são inimigos que atiraram há pouco. Pressione <b>M</b> para fechar.',
        zones: [['Noroeste', 'Bosque Noroeste'], ['Nordeste', 'Mata Nordeste'], ['Centro', 'Clareira Central'], ['Sudoeste', 'Trilha do Sul'], ['Sudeste', 'Lago Selvagem']]
      }
    };
    function syncMapUI() {
      var info = MAP_INFO[currentMap];
      document.querySelectorAll('.mapCard').forEach(function (c) {
        var sel = c.getAttribute('data-map') === currentMap;
        c.classList.toggle('sel', sel);
        var st = c.querySelector('.mapState');
        if (st) st.textContent = sel ? '✓ MAPA SELECIONADO' : 'TOCAR PARA SELECIONAR';
      });
      var ft = $('fullMapTitle'); if (ft) ft.textContent = info.full;
      var fd = $('fullMapDesc'); if (fd) fd.innerHTML = info.fullDesc;
      var zl = $('zoneList');
      if (zl) zl.innerHTML = info.zones.map(function (z) { return '<div><b>' + z[0] + '</b> — ' + z[1] + '</div>'; }).join('') + '<div><b>Durante o jogo</b> — tecla M amplia o mapa</div>';
      var lt = $('legendTerrain');
      if (lt) lt.innerHTML = currentMap === 'forest' ? '<i style="background:#2f5523"></i>Mata e cabanas' : '<i style="background:#3d434e"></i>Quarteirões';
    }
    function buildMapMenu() {
      var defs = [
        { id: 'city', name: 'Cidade', meta: 'AMBIENTE URBANO · 5 ZONAS', desc: '25 quarteirões, ruas largas, prédios altos e carros estacionados. Combate aberto, rotas rápidas e tiroteio de rua em rua.' },
        { id: 'forest', name: 'Floresta', meta: 'MATA DENSA · 5 ZONAS', desc: '175 árvores, trilhas de terra em cruz, clareira central, 5 cabanas de madeira, pedras, troncos caídos, torre de vigia e um lago. Cobertura em todo canto — perfeito para emboscada.' }
      ];
      ['mapGridHome', 'mapGridPane'].forEach(function (gid) {
        var grid = $(gid); if (!grid) return;
        grid.innerHTML = '';
        defs.forEach(function (m) {
          var b = document.createElement('button');
          b.type = 'button';
          b.className = 'mapCard' + (m.id === currentMap ? ' sel' : '');
          b.setAttribute('data-map', m.id);
          b.setAttribute('aria-label', 'Jogar no mapa ' + m.name);
          b.innerHTML = '<span class="mapMeta">' + m.meta + '</span><span class="mapName">' + m.name + '</span><span class="mapDesc">' + m.desc + '</span><span class="mapState">' + (m.id === currentMap ? '✓ MAPA SELECIONADO' : 'TOCAR PARA SELECIONAR') + '</span>';
          b.addEventListener('click', function () {
            audioInit();
            if (currentMap !== m.id) { setMap(m.id); tone(660, 990, 0.1, 'sine', 0.2); }
          });
          grid.appendChild(b);
        });
      });
    }
    function setMap(id) {
      if (!MAP_INFO[id] || typeof cityGroup === 'undefined') return;
      clearWall();
      currentMap = id;
      colliders = id === 'forest' ? forestColliders : cityColliders;
      cityGroup.visible = id === 'city';
      forestGroup.visible = id === 'forest';
      if (id === 'forest') {
        scene.background.set(0x77975c);
        scene.fog.color.set(0x5c7247); scene.fog.near = 45; scene.fog.far = 300;
        hemi.color.set(0xd6ecb4); hemi.groundColor.set(0x44542e); hemi.intensity = 1.25;
        sun.color.set(0xffe9a8); sun.intensity = 2.2;
      } else {
        scene.background.set(0x46506e);
        scene.fog.color.set(0x3d3a4d); scene.fog.near = 55; scene.fog.far = 320;
        hemi.color.set(0xaebfe8); hemi.groundColor.set(0x55483a); hemi.intensity = 1.15;
        sun.color.set(0xffb37a); sun.intensity = 2.3;
      }
      layoutPickups();
      if (state === 'menu' || state === 'ended') {
        var sp = mapSpawnPoint();
        player.pos.set(sp.x, 0, sp.z); player.velX = 0; player.velZ = 0;
        bots.forEach(function (b) { respawnBot(b); });
      }
      syncMapUI();
      drawMenuMap();
      if (bigMapOn) drawMapOn($('bigMap').getContext('2d'), 640, true);
      updateHUD();
    }

    /* ============================== FX: TRACERS + PARTICLES ============================== */
    var tracers = [];
    var tracerMatA = new THREE.LineBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.9 });
    var tracerMatB = new THREE.LineBasicMaterial({ color: 0xff7a5e, transparent: true, opacity: 0.9 });
    function spawnTracer(a, b, mine) {
      var geo = new THREE.BufferGeometry().setFromPoints([a, b]);
      var line = new THREE.Line(geo, mine ? tracerMatA : tracerMatB);
      scene.add(line);
      tracers.push({ line: line, ttl: 0.055 });
    }
    function updateTracers(dt) {
      for (var i = tracers.length - 1; i >= 0; i--) {
        tracers[i].ttl -= dt;
        if (tracers[i].ttl <= 0) {
          scene.remove(tracers[i].line);
          tracers[i].line.geometry.dispose();
          tracers.splice(i, 1);
        }
      }
    }
    // Soft round particle sprite
    function dotTexture() {
      var cv = document.createElement('canvas'); cv.width = cv.height = 32;
      var g = cv.getContext('2d');
      var gr = g.createRadialGradient(16, 16, 2, 16, 16, 16);
      gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, 32, 32);
      return new THREE.CanvasTexture(cv);
    }
    var PMAX = 240;
    var pGeo = new THREE.BufferGeometry();
    var pPos = new Float32Array(PMAX * 3), pCol = new Float32Array(PMAX * 3);
    pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
    pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
    var pMat = new THREE.PointsMaterial({ size: 0.14, map: dotTexture(), vertexColors: true, transparent: true, depthWrite: false });
    var pPoints = new THREE.Points(pGeo, pMat);
    pPoints.frustumCulled = false;
    scene.add(pPoints);
    var particles = [];
    for (var pi = 0; pi < PMAX; pi++) { particles.push({ life: 0, vx: 0, vy: 0, vz: 0 }); pPos[pi * 3 + 1] = -50; }
    var pNext = 0;
    function spawnParticles(x, y, z, color, n, speed) {
      var col = new THREE.Color(color);
      for (var i = 0; i < n; i++) {
        var p = particles[pNext], idx = pNext; pNext = (pNext + 1) % PMAX;
        p.life = 0.35 + Math.random() * 0.3;
        pPos[idx * 3] = x; pPos[idx * 3 + 1] = y; pPos[idx * 3 + 2] = z;
        pCol[idx * 3] = col.r; pCol[idx * 3 + 1] = col.g; pCol[idx * 3 + 2] = col.b;
        var th = Math.random() * Math.PI * 2, ph = Math.random() * Math.PI;
        var sp = speed * (0.4 + Math.random() * 0.8);
        p.vx = Math.sin(ph) * Math.cos(th) * sp; p.vy = Math.abs(Math.cos(ph)) * sp * 0.9; p.vz = Math.sin(ph) * Math.sin(th) * sp;
      }
      pGeo.attributes.color.needsUpdate = true;
    }
    function updateParticles(dt) {
      var any = false;
      for (var i = 0; i < PMAX; i++) {
        var p = particles[i];
        if (p.life <= 0) continue;
        any = true;
        p.life -= dt;
        p.vy -= 9 * dt;
        pPos[i * 3] += p.vx * dt; pPos[i * 3 + 1] += p.vy * dt; pPos[i * 3 + 2] += p.vz * dt;
        if (p.life <= 0) pPos[i * 3 + 1] = -50;
      }
      if (any) pGeo.attributes.position.needsUpdate = true;
    }

    /* ============================== ELEMENTOS E PODERES ============================== */
    var ELEMENTS = [
      { id: 'fogo', name: 'Fogo', color: 0xff7a29, color2: 0xffd23e, css: '#ff7a29', tag: 'Explosões e chamas que continuam queimando.',
        icon: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2c.5 3.2-.8 5.2-2.2 7C8.5 10.6 7 12.3 7 14.7A5 5 0 0 0 12 19.7a5 5 0 0 0 5-5c0-1.7-.8-3.1-1.7-4.4-.3 1.1-1 2-1.9 2.5.4-3.5-.1-7.5-1.4-10.8z"/></svg>',
        powers: [
          { name: 'Bola de Fogo', desc: 'Projétil explosivo que incendeia a área do impacto.' },
          { name: 'Escudo de Chamas', desc: 'Escudo de 60 que queima quem chegar perto.' },
          { name: 'Chuva de Meteoros', desc: '6 meteoros caem ao redor da mira.' },
          { name: 'Rio de Lava', desc: 'Poça de lava na mira que ferve quem pisar: 30 de dano por segundo.' },
          { name: 'Inferno', desc: 'Explosão colossal ao seu redor: 115 de dano.' } ] },
      { id: 'gelo', name: 'Gelo', color: 0x6ee7ff, color2: 0x3aa0ff, css: '#5fd4ff', tag: 'Congela, atrasa e controla o campo de batalha.',
        icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M12 2v20M3.5 7l17 10M20.5 7l-17 10M12 2L9.8 4.4M12 2l2.2 2.4M12 22l-2.2-2.4M12 22l2.2-2.4"/></svg>',
        powers: [
          { name: 'Lança de Gelo', desc: 'Projétil rápido que deixa o inimigo 45% mais lento.' },
          { name: 'Armadura de Gelo', desc: 'Escudo de 75 e aura que atrasa inimigos próximos.' },
          { name: 'Nova Glacial', desc: 'Congela todos os inimigos ao redor por 2,2s.' },
          { name: 'Nevasca', desc: 'Tempestade de neve na mira: inimigos 50% mais lentos e 8 de dano por segundo.' },
          { name: 'Era Glacial', desc: 'Congela uma área inteira por 4s, com 45 de dano.' } ] },
      { id: 'raio', name: 'Raio', color: 0xffd83d, color2: 0x9d7bff, css: '#ffd83d', tag: 'Velocidade absurda e descargas em cadeia.',
        icon: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M13.2 2L4.5 13.6h5.7L8.8 22l8.7-11.6h-5.7L13.2 2z"/></svg>',
        powers: [
          { name: 'Relâmpago', desc: 'Raio instantâneo na mira que salta para outro inimigo.' },
          { name: 'Passo Relâmpago', desc: 'Avanço instantâneo de 11 m para frente.' },
          { name: 'Campo Estático', desc: 'Campo elétrico que fere e atrasa quem entrar.' },
          { name: 'Esfera de Plasma', desc: 'Orbe de plasma gigante que explode com 70 de dano em área.' },
          { name: 'Julgamento do Céu', desc: 'Raios caem em TODOS os inimigos visíveis.' } ] },
      { id: 'agua', name: 'Água', color: 0x38b6ff, color2: 0x2ee6c8, css: '#38b6ff', tag: 'Cura, empurrões e a força da maré.',
        icon: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.5c3.2 4.1 6.3 7.7 6.3 11.3a6.3 6.3 0 1 1-12.6 0C5.7 10.2 8.8 6.6 12 2.5z"/></svg>',
        powers: [
          { name: 'Jato Pressurizado', desc: 'Projétil de água que empurra o inimigo para longe.' },
          { name: 'Maré Curativa', desc: 'Recupera 45 de vida e ainda ganha um escudo leve.' },
          { name: 'Gêiser', desc: 'Erupção na mira: 45 de dano e atordoa por 1,6s.' },
          { name: 'Névoa Restauradora', desc: 'Névoa mágica: cura 30, escudo de 35 e os bots perdem você de vista.' },
          { name: 'Tsunami', desc: 'Onda gigante que varre a rua à sua frente.' } ] },
      { id: 'terra', name: 'Terra', color: 0xc98d4b, color2: 0x8fce5a, css: '#d29a55', tag: 'Defesa sólida e impactos pesados.',
        icon: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M2.5 19.5L9 6.8l3.8 5.4 2.7-3.4 6 10.7h-19z"/></svg>',
        powers: [
          { name: 'Rocha Arremessada', desc: 'Pedra pesada com explosão de 48 de dano.' },
          { name: 'Muralha de Pedra', desc: 'Levanta uma parede de pedra de cobertura por 9s.' },
          { name: 'Terremoto', desc: 'Abala o chão: dano e atordoamento ao redor.' },
          { name: 'Erupção de Cristal', desc: 'Cristais explodem na mira: 70 de dano e lentidão de 40%.' },
          { name: 'Meteoro Titã', desc: 'Rocha gigante esmaga a área da mira: 125 de dano.' } ] },
      { id: 'vento', name: 'Vento', color: 0x7dff9a, color2: 0x3ecf8e, css: '#7dff9a', tag: 'Mobilidade aérea e tornados.',
        icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><path d="M3 8h9.5a2.8 2.8 0 1 0-2.8-2.8M2 12.5h14a2.8 2.8 0 1 1-2.8 2.8M4 17h6"/></svg>',
        powers: [
          { name: 'Lâmina de Vento', desc: 'Projétil veloz que empurra o inimigo.' },
          { name: 'Impulso Aéreo', desc: 'Salto poderoso com planeio — e libera o pulo na parede.' },
          { name: 'Ciclone', desc: 'Tornado na mira que puxa e fere os inimigos.' },
          { name: 'Onda Sônica', desc: 'Estrondo à sua frente: 35 de dano, empurrão forte e atordoa.' },
          { name: 'Furacão', desc: 'Tornado gigante que avança varrendo a rua.' } ] }
    ];

    /* ============================== ENTITIES ============================== */
    var MATCH_TIME = 300, WIN_KILLS = 20;
    var state = 'menu'; // menu | playing | paused | ended
    var matchTime = MATCH_TIME, matchClock = 0;

    /* ============================== ARSENAL / TROCA DE ARMAS ============================== */
    var WEAPONS = [
      { key: '1', name: 'Pistola', short: 'Pistola', mag: 12, reserve: 96, maxReserve: 144, dmg: 18, dmgHead: 42, interval: 0.24, auto: false, reload: 1.0, spread: 0.004, aimFov: 60, pellets: 1, falloffFrom: 30, color: 0x3a3f47 },
      { key: '2', name: 'Rifle de Assalto', short: 'Rifle', mag: 30, reserve: 120, maxReserve: 240, dmg: 26, dmgHead: 55, interval: 0.105, auto: true, reload: 1.5, spread: 0.006, aimFov: 52, pellets: 1, falloffFrom: 45, color: 0x1b1e24 },
      { key: '3', name: 'Escopeta', short: 'Escopeta', mag: 6, reserve: 36, maxReserve: 60, dmg: 12, dmgHead: 20, interval: 0.88, auto: false, reload: 2.3, spread: 0.045, aimFov: 58, pellets: 6, falloffFrom: 14, color: 0x4a3220 },
      { key: '4', name: 'Rifle de Precisão', short: 'Precisão', mag: 5, reserve: 30, maxReserve: 45, dmg: 90, dmgHead: 160, interval: 1.35, auto: false, reload: 2.4, spread: 0.0012, aimFov: 20, pellets: 1, falloffFrom: 999, color: 0x232830 },
      { key: '5', name: 'Metralhadora Leve', short: 'SMG', mag: 40, reserve: 160, maxReserve: 320, dmg: 16, dmgHead: 34, interval: 0.07, auto: true, reload: 1.6, spread: 0.011, aimFov: 55, pellets: 1, falloffFrom: 26, color: 0x37414d, locked: true, price: 800, shopDesc: 'Cadência altíssima e pente de 40 tiros. Derrete inimigos de perto e em movimento.' },
      { key: '6', name: 'Fuzil Pesado', short: 'Pesado', mag: 20, reserve: 80, maxReserve: 160, dmg: 40, dmgHead: 85, interval: 0.17, auto: true, reload: 1.9, spread: 0.007, aimFov: 50, pellets: 1, falloffFrom: 55, color: 0x2c2f26, locked: true, price: 1300, shopDesc: 'Calibre grosso: 40 de dano por tiro com alcance de rifle. Mais lento, mas cada acerto pesa.' },
      { key: '7', name: 'Lança-Granadas', short: 'Granadas', mag: 4, reserve: 24, maxReserve: 40, dmg: 75, dmgHead: 75, interval: 1.0, auto: false, reload: 2.6, spread: 0.002, aimFov: 56, pellets: 1, falloffFrom: 999, color: 0x4d4437, locked: true, price: 1800, explosive: true, shopDesc: 'Granadas explosivas em arco: 75 de dano em área, na cor do seu elemento. Perfeito para grupos e cantos de rua.' }
    ];
    var curWeapon = 1; // começa com o rifle

    /* ============================== LOJA: CRÉDITOS E POSSE ============================== */
    var credits = 800; // saldo inicial: já dá para a primeira compra
    var ownedWeapons = WEAPONS.map(function () { return false; });
    var ownedShop = {};    // 'elIdx-slot' -> true (poder da loja comprado)
    var equippedShop = {}; // 'elIdx-slot' -> true (poder da loja equipado no lugar do original)
    function weaponLocked(i) { return !!WEAPONS[i].locked && !ownedWeapons[i]; }
    function syncCreditsUI() {
      var cn = document.getElementById('coinNum'); if (cn) cn.textContent = credits;
      var sb = document.getElementById('shopBalance'); if (sb) sb.textContent = credits;
    }
    var coinToastTimer = 0;
    function coinPop(txt) {
      var el = document.getElementById('coinToast'); if (!el) return;
      el.textContent = txt; el.style.opacity = 1;
      if (coinToastTimer) clearTimeout(coinToastTimer);
      coinToastTimer = setTimeout(function () { el.style.opacity = 0; }, 1500);
      syncCreditsUI();
    }
    function addCredits(n, label) {
      credits += n;
      coinPop('+' + n + ' CRÉDITOS' + (label ? ' — ' + label : ''));
    }

    /* ============================== SKINS DO PERSONAGEM E EQUIPAMENTOS ============================== */
    var SKINS = [
      { name: 'Operador', price: 0, desc: 'Uniforme azul padrão do esquadrão.', shirt: 0x3a6fd8, pants: 0x2c3038, tone: 0xc9986a, cap: 0x274b85, accent: 0xffb020 },
      { name: 'Urbano', price: 0, desc: 'Cinza urbano para se misturar na cidade.', shirt: 0x5a6068, pants: 0x23262c, tone: 0xa9744f, cap: 0x33373e, accent: 0x9fb4cc },
      { name: 'Deserto', price: 400, desc: 'Camuflagem de areia e couro.', shirt: 0xc2a15c, pants: 0x8a744a, tone: 0xb9825c, cap: 0xa8894e, accent: 0xd88f2e },
      { name: 'Ártico', price: 500, desc: 'Branco gelo para operações no frio.', shirt: 0xdfe9f2, pants: 0xb9c9d8, tone: 0xe0b08a, cap: 0xcfe0ee, accent: 0x6ee7ff },
      { name: 'Noturno', price: 600, desc: 'Preto total: some na sombra dos prédios.', shirt: 0x17181c, pants: 0x101114, tone: 0x8a5f43, cap: 0x0c0d10, accent: 0xff5252 },
      { name: 'Neon Cyber', price: 900, desc: 'Roxo e ciano brilhando no neon da cidade.', shirt: 0x7a3fd0, pants: 0x241a3e, tone: 0xd9a066, cap: 0x5326a8, accent: 0x2ee6c8 },
      { name: 'Dourado', price: 1500, desc: 'A skin dos campeões: ouro de verdade.', shirt: 0xd9a41f, pants: 0x6e5510, tone: 0xc9986a, cap: 0xb8860b, accent: 0xffe066 }
    ];
    var selSkin = 0;
    var ownedSkins = {};
    SKINS.forEach(function (s, i) { if (!s.price) ownedSkins[i] = true; });
    var GEAR = [
      { id: 'colete', name: 'Colete Reforçado', price: 900, desc: '+25 de vida máxima em todas as partidas (100 → 125).' },
      { id: 'placa', name: 'Placa de Escudo', price: 800, desc: 'Seu escudo base sobe de 50 para 90 — e continua regenerando sozinho.' },
      { id: 'botas', name: 'Botas Táticas', price: 700, desc: '+8% de velocidade de movimento: andar, correr e deslizar.' },
      { id: 'recarga', name: 'Kit de Recarga Tática', price: 750, desc: 'Recarrega qualquer arma 25% mais rápido.' }
    ];
    var ownedGear = {};
    var speedMul = 1, reloadMul = 1;
    function hexCss(n) { return '#' + ('000000' + n.toString(16)).slice(-6); }
    function applyGear() {
      player.maxHp = ownedGear.colete ? 125 : 100;
      player.maxShield = ownedGear.placa ? 90 : 50;
      speedMul = ownedGear.botas ? 1.08 : 1;
      reloadMul = ownedGear.recarga ? 0.75 : 1;
      if (player.hp > player.maxHp) player.hp = player.maxHp;
      if (player.shieldT <= 0 && player.shieldHp > player.maxShield) player.shieldHp = player.maxShield;
    }
    function selectSkin(i) {
      if (!ownedSkins[i]) return;
      selSkin = i;
      buildGunModel(curWeapon); // luva e detalhes da arma ganham as cores da skin
      refreshCharPreview();
      renderSkins();
      syncCreditsUI();
    }
    function buySkin(i) {
      var s = SKINS[i];
      if (ownedSkins[i] || credits < s.price) return;
      credits -= s.price;
      ownedSkins[i] = true;
      tone(660, 990, 0.12, 'sine', 0.25); tone(990, 1320, 0.14, 'sine', 0.2, 0.09);
      selectSkin(i);
      afterShopChange();
    }
    function buyGear(id) {
      var g = null;
      GEAR.forEach(function (it) { if (it.id === id) g = it; });
      if (!g || ownedGear[id] || credits < g.price) return;
      credits -= g.price;
      ownedGear[id] = true;
      applyGear();
      if (id === 'colete') player.hp = player.maxHp;
      if (id === 'placa') player.shieldHp = player.maxShield;
      tone(660, 990, 0.12, 'sine', 0.25); tone(990, 1320, 0.14, 'sine', 0.2, 0.09);
      afterShopChange();
      updateHUD();
    }
    function skinRow(i) {
      var s = SKINS[i], owned = !!ownedSkins[i], sel = i === selSkin;
      var row = document.createElement('div');
      row.className = 'skinRow' + (sel ? ' sel' : '');
      row.innerHTML = '<span class="swatch" style="background:linear-gradient(135deg,' + hexCss(s.shirt) + ' 0 55%,' + hexCss(s.accent) + ' 55% 100%)"></span>' +
        '<span class="sinfo"><span class="sname"></span><span class="sdesc"></span></span>';
      row.querySelector('.sname').textContent = s.name;
      row.querySelector('.sdesc').textContent = s.desc;
      var btn = document.createElement('button'); btn.type = 'button'; btn.className = 'miniBtn';
      if (sel) { btn.textContent = '✓ EQUIPADA'; btn.classList.add('equipped'); btn.disabled = true; }
      else if (owned) { btn.textContent = 'EQUIPAR'; btn.classList.add('equip'); btn.addEventListener('click', function () { audioInit(); selectSkin(i); tone(660, 990, 0.1, 'sine', 0.2); }); }
      else if (credits >= s.price) { btn.textContent = 'COMPRAR · ' + s.price; btn.addEventListener('click', function () { audioInit(); buySkin(i); }); }
      else { btn.textContent = 'FALTAM ' + (s.price - credits); btn.disabled = true; }
      row.appendChild(btn);
      return row;
    }
    function renderSkins() {
      ['skinGrid', 'shopSkins'].forEach(function (id) {
        var c = document.getElementById(id); if (!c) return;
        c.innerHTML = '';
        SKINS.forEach(function (s, i) { c.appendChild(skinRow(i)); });
      });
      var nm = document.getElementById('charSkinName');
      if (nm) nm.textContent = SKINS[selSkin].name;
    }

    /* ----- personagem 3D do menu: prévia girando com a skin equipada ----- */
    var charRenderer = null, charScene = null, charCam = null, charGrp = null;
    function buildCharMesh(sk) {
      var g = new THREE.Group();
      var pants = new THREE.MeshStandardMaterial({ color: sk.pants, roughness: 0.9 });
      var shirt = new THREE.MeshStandardMaterial({ color: sk.shirt, roughness: 0.8 });
      var toneM = new THREE.MeshStandardMaterial({ color: sk.tone, roughness: 0.7 });
      var capM = new THREE.MeshStandardMaterial({ color: sk.cap, roughness: 0.8 });
      var accM = new THREE.MeshStandardMaterial({ color: sk.accent, roughness: 0.4, metalness: 0.3, emissive: sk.accent, emissiveIntensity: 0.35 });
      var legL = new THREE.Mesh(new THREE.BoxGeometry(0.23, 0.78, 0.23), pants);
      legL.position.set(-0.14, 0.39, 0); g.add(legL);
      var legR = legL.clone(); legR.position.x = 0.14; g.add(legR);
      var torso = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.74, 0.36), shirt);
      torso.position.y = 1.15; torso.castShadow = true; g.add(torso);
      var vest = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.4, 0.4),
        new THREE.MeshStandardMaterial({ color: 0x22252b, roughness: 0.9 }));
      vest.position.y = 1.18; g.add(vest);
      var stripe = new THREE.Mesh(new THREE.BoxGeometry(0.69, 0.07, 0.41), accM);
      stripe.position.y = 1.33; g.add(stripe);
      var head = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.36, 0.34), toneM);
      head.position.y = 1.72; head.castShadow = true; g.add(head);
      var cap = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.1, 0.38), capM);
      cap.position.y = 1.93; g.add(cap);
      var brim = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.04, 0.22), capM);
      brim.position.set(0, 1.89, 0.28); g.add(brim);
      var armR = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.55), shirt);
      armR.position.set(0.3, 1.32, 0.3); g.add(armR);
      var armL = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.45), shirt);
      armL.position.set(-0.2, 1.3, 0.24); g.add(armL);
      var gun = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.14, 0.78),
        new THREE.MeshStandardMaterial({ color: 0x17191d, roughness: 0.4, metalness: 0.6 }));
      gun.position.set(0.18, 1.36, 0.55); g.add(gun);
      var tip = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.05, 0.1), accM);
      tip.position.set(0.18, 1.36, 0.92); g.add(tip);
      g.userData.legL = legL; g.userData.legR = legR;
      return g;
    }
    function initCharPreview() {
      var cv = document.getElementById('charCanvas');
      if (!cv || charRenderer) return;
      try { charRenderer = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true }); }
      catch (e) { charRenderer = null; return; }
      charRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      charRenderer.setSize(240, 320, false);
      charScene = new THREE.Scene();
      charCam = new THREE.PerspectiveCamera(36, 240 / 320, 0.1, 60);
      charCam.position.set(0.6, 1.7, 4.6);
      charCam.lookAt(0, 1.02, 0);
      charScene.add(new THREE.HemisphereLight(0xcfe0ff, 0x3a3f4a, 1.5));
      var key = new THREE.DirectionalLight(0xffe0b0, 2.2); key.position.set(2.5, 4, 3); charScene.add(key);
      var rim = new THREE.DirectionalLight(0x6fb7ff, 1.1); rim.position.set(-3, 2, -2.5); charScene.add(rim);
      var floor = new THREE.Mesh(new THREE.CircleGeometry(1.25, 28),
        new THREE.MeshStandardMaterial({ color: 0x1a2029, roughness: 1 }));
      floor.rotation.x = -Math.PI / 2; floor.position.y = 0.01; charScene.add(floor);
      var ring = new THREE.Mesh(new THREE.RingGeometry(1.05, 1.18, 28),
        new THREE.MeshBasicMaterial({ color: 0xffb020, transparent: true, opacity: 0.55, side: THREE.DoubleSide }));
      ring.rotation.x = -Math.PI / 2; ring.position.y = 0.02; charScene.add(ring);
      charGrp = buildCharMesh(SKINS[selSkin]);
      charScene.add(charGrp);
    }
    function refreshCharPreview() {
      if (!charScene || !charGrp) return;
      charScene.remove(charGrp);
      charGrp = buildCharMesh(SKINS[selSkin]);
      charScene.add(charGrp);
    }
    var switchT = 0;
    function wState(p, i) { return p.weapons[i]; }
    function curW() { return WEAPONS[curWeapon]; }
    function syncAmmoMirror() { var s = player.weapons[curWeapon]; player.ammo = s.ammo; player.reserve = s.reserve; }

    var player = {
      isPlayer: true, name: 'Você', hp: 100, maxHp: 100, alive: true,
      pos: new THREE.Vector3(0, 0, streetCenter(5) - 4), vy: 0, grounded: true,
      velX: 0, velZ: 0, eyeH: 1.66, crouching: false,
      yaw: 0, pitch: 0, kills: 0, deaths: 0,
      weapons: WEAPONS.map(function (w) { return { ammo: w.mag, reserve: w.reserve }; }),
      ammo: 30, reserve: 120, reloading: false, reloadT: 0, reloadDur: 1.5,
      lastShot: 0, lastHurt: -99, respawnT: 0, killerName: '',
      shieldHp: 50, maxShield: 50, shieldT: 0, healT: 0, glideT: 0, auraDps: 0, auraSlow: 0, auraTick: 0
    };
    var EYE = 1.66, EYE_CROUCH = 1.12;
    // Look targets: the mouse writes here, the camera eases toward them each frame.
    var yawTarget = 0, pitchTarget = 0;
    function setLook(yaw, pitch) {
      yawTarget = yaw; pitchTarget = Math.max(-1.35, Math.min(1.35, pitch));
      player.yaw = yawTarget; player.pitch = pitchTarget;
    }

    function nameSprite(text, color) {
      var cv = document.createElement('canvas'); cv.width = 256; cv.height = 56;
      var g = cv.getContext('2d');
      g.fillStyle = 'rgba(5,8,14,0.55)';
      var w = Math.min(246, g.measureText(text).width + 90);
      g.beginPath(); g.roundRect((256 - w) / 2, 8, w, 38, 9); g.fill();
      g.font = 'bold 25px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillStyle = color || '#ffffff'; g.fillText(text, 128, 28);
      var tx = new THREE.CanvasTexture(cv); tx.colorSpace = THREE.SRGBColorSpace;
      var sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tx, depthTest: false, transparent: true }));
      sp.scale.set(2.5, 0.55, 1); sp.renderOrder = 10;
      return sp;
    }
    function hpSprite() {
      var cv = document.createElement('canvas'); cv.width = 128; cv.height = 18;
      var tx = new THREE.CanvasTexture(cv); tx.colorSpace = THREE.SRGBColorSpace;
      var sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tx, depthTest: false, transparent: true }));
      sp.scale.set(1.35, 0.19, 1); sp.renderOrder = 10;
      sp.userData.cv = cv; sp.userData.tx = tx;
      return sp;
    }
    function drawHpBar(sp, frac) {
      var g = sp.userData.cv.getContext('2d');
      g.clearRect(0, 0, 128, 18);
      g.fillStyle = 'rgba(5,8,14,0.6)'; g.fillRect(0, 0, 128, 18);
      g.fillStyle = frac > 0.5 ? '#57e389' : (frac > 0.25 ? '#ffb020' : '#ff5252');
      g.fillRect(2, 2, 124 * Math.max(0, frac), 14);
      sp.userData.tx.needsUpdate = true;
    }

    var BOT_DEFS = [
      { name: 'RafaelX', color: 0xd64541 }, { name: 'DudaFPS', color: 0x3f8f5f },
      { name: 'Kaique07', color: 0x3a6fd8 }, { name: 'LariSniper', color: 0xb0529e },
      { name: 'Bielzada', color: 0xd88f2e }, { name: 'NinaWar', color: 0x37a8b8 },
      { name: 'FenixBR', color: 0x7a5fd0 }
    ];
    var bots = [];
    function makeBotMesh(color) {
      var g = new THREE.Group();
      var pants = new THREE.MeshStandardMaterial({ color: 0x2c3038, roughness: 0.9 });
      var shirt = new THREE.MeshStandardMaterial({ color: color, roughness: 0.8 });
      var skin = new THREE.MeshStandardMaterial({ color: 0xc9986a, roughness: 0.7 });
      var legL = new THREE.Mesh(new THREE.BoxGeometry(0.23, 0.78, 0.23), pants);
      legL.position.set(-0.14, 0.39, 0); g.add(legL);
      var legR = legL.clone(); legR.position.x = 0.14; g.add(legR);
      var torso = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.74, 0.36), shirt);
      torso.position.y = 1.15; torso.castShadow = true; g.add(torso);
      var vest = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.4, 0.4),
        new THREE.MeshStandardMaterial({ color: 0x22252b, roughness: 0.9 }));
      vest.position.y = 1.18; g.add(vest);
      var head = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.36, 0.34), skin);
      head.position.y = 1.72; head.castShadow = true; g.add(head);
      var cap = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.1, 0.38), shirt);
      cap.position.y = 1.93; g.add(cap);
      var brim = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.04, 0.22), shirt);
      brim.position.set(0, 1.89, 0.28); g.add(brim);
      var armR = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.55), shirt);
      armR.position.set(0.3, 1.32, 0.3); g.add(armR);
      var armL = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.45), shirt);
      armL.position.set(-0.2, 1.3, 0.24); g.add(armL);
      var gun = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.14, 0.78),
        new THREE.MeshStandardMaterial({ color: 0x17191d, roughness: 0.4, metalness: 0.6 }));
      gun.position.set(0.18, 1.36, 0.55); g.add(gun);
      g.userData.legL = legL; g.userData.legR = legR; g.userData.gun = gun;
      return g;
    }
    BOT_DEFS.forEach(function (def, i) {
      var grp = makeBotMesh(def.color);
      scene.add(grp);
      var nm = nameSprite(def.name, '#ffd9a0'); nm.position.y = 2.35; grp.add(nm);
      var hb = hpSprite(); hb.position.y = 2.12; grp.add(hb); drawHpBar(hb, 1);
      var sp = randomStreetPoint(30);
      var bot = {
        isPlayer: false, name: def.name, hp: 100, maxHp: 100, alive: true,
        pos: new THREE.Vector3(sp.x, 0, sp.z), grp: grp, hpBar: hb,
        yaw: Math.random() * Math.PI * 2, kills: 0, deaths: 0,
        wp: null, wpT: 0, target: null, reactT: 0, burstLeft: 0, burstT: 0, nextBurst: 1 + Math.random() * 1.5,
        strafeDir: 1, strafeT: 0, walkPhase: Math.random() * 6, respawnT: 0, deathT: 0,
        lastShotAt: 0, skill: 0.85 + (i % 4) * 0.12, stuckT: 0, lastPos: new THREE.Vector3(),
        elIdx: i % ELEMENTS.length, powerT: 5 + Math.random() * 5,
        burnT: 0, burnDps: 0, burnSrc: null, burnAcc: 0, slowT: 0, slowF: 0, freezeT: 0, stunT: 0, tintOn: false
      };
      grp.position.copy(bot.pos);
      bots.push(bot);
    });
    var entities = [player].concat(bots);

    /* ============================== WEAPON VIEWMODEL ============================== */
    var gunGrp = new THREE.Group();
    var muzzle = null, flash = null;
    function buildGunModel(idx) {
      while (gunGrp.children.length) { var ch = gunGrp.children[0]; gunGrp.remove(ch); }
      var w = WEAPONS[idx];
      var dark = new THREE.MeshStandardMaterial({ color: w.color, roughness: 0.35, metalness: 0.7 });
      var dark2 = new THREE.MeshStandardMaterial({ color: 0x2a2e36, roughness: 0.5, metalness: 0.5 });
      var accent = new THREE.MeshStandardMaterial({ color: SKINS[selSkin].accent, roughness: 0.5, metalness: 0.4 });
      var handMat = new THREE.MeshStandardMaterial({ color: SKINS[selSkin].tone, roughness: 0.8 });
      function box(sx, sy, sz, x, y, z, mat, rx) { var m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat || dark); m.position.set(x, y, z); if (rx) m.rotation.x = rx; gunGrp.add(m); return m; }
      function tube(r, len, x, y, z, mat) { var m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 10), mat || dark2); m.rotation.x = Math.PI / 2; m.position.set(x, y, z); gunGrp.add(m); return m; }
      if (idx === 0) { // Pistola: curta e leve
        box(0.09, 0.13, 0.34, 0, 0, -0.08);
        box(0.07, 0.07, 0.2, 0, 0.05, -0.3, dark2);
        box(0.08, 0.2, 0.1, 0, -0.16, 0.04, dark, 0.3);
        box(0.02, 0.05, 0.03, 0, 0.11, -0.36, dark2);
        box(0.09, 0.09, 0.13, 0.01, -0.12, -0.1, handMat);
      } else if (idx === 2) { // Escopeta: cano grosso + coronha de madeira
        tube(0.05, 0.62, 0, 0.03, -0.4);
        box(0.1, 0.13, 0.3, 0, 0, -0.05);
        box(0.09, 0.11, 0.24, 0, -0.04, -0.38, new THREE.MeshStandardMaterial({ color: 0x6b4423, roughness: 0.8 }));
        box(0.09, 0.15, 0.26, 0, -0.03, 0.3, new THREE.MeshStandardMaterial({ color: 0x6b4423, roughness: 0.8 }));
        box(0.08, 0.18, 0.1, 0, -0.16, 0.08, dark, 0.3);
        box(0.09, 0.09, 0.14, 0.01, -0.09, -0.36, handMat);
      } else if (idx === 3) { // Precisão: cano longo + luneta completa (montagem, tubo, ocular com lente)
        box(0.1, 0.14, 0.5, 0, 0, -0.02);
        tube(0.024, 0.62, 0, 0.03, -0.55);
        box(0.03, 0.07, 0.03, 0, 0.1, -0.2, dark2);
        box(0.03, 0.07, 0.03, 0, 0.1, 0.04, dark2);
        tube(0.052, 0.34, 0, 0.17, -0.08, dark);
        tube(0.064, 0.08, 0, 0.17, -0.26, dark2);
        var eyeLens = new THREE.Mesh(new THREE.CircleGeometry(0.042, 20),
          new THREE.MeshBasicMaterial({ color: 0x9fd8ff }));
        eyeLens.position.set(0, 0.17, 0.096); gunGrp.add(eyeLens);
        var eyeRing = new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.013, 8, 22), dark2);
        eyeRing.position.set(0, 0.17, 0.09); gunGrp.add(eyeRing);
        var objLens = new THREE.Mesh(new THREE.CircleGeometry(0.05, 20),
          new THREE.MeshBasicMaterial({ color: 0x2a7fff }));
        objLens.position.set(0, 0.17, -0.303); objLens.rotation.y = Math.PI; gunGrp.add(objLens);
        box(0.08, 0.22, 0.11, 0, -0.17, -0.02, dark2, 0.2);
        box(0.09, 0.16, 0.24, 0, -0.02, 0.34, dark);
        box(0.09, 0.09, 0.14, 0.01, -0.1, -0.28, handMat);
      } else if (idx === 4) { // SMG da loja: compacta, com tambor
        box(0.1, 0.14, 0.4, 0, 0, -0.05);
        tube(0.026, 0.3, 0, 0.02, -0.38);
        tube(0.085, 0.09, 0, -0.13, -0.08, dark2);
        box(0.08, 0.18, 0.1, 0, -0.15, 0.12, dark, 0.3);
        box(0.09, 0.12, 0.18, 0, -0.01, 0.28, dark);
        box(0.02, 0.05, 0.03, 0, 0.12, -0.3, dark2);
        box(0.09, 0.09, 0.13, 0.01, -0.1, -0.2, handMat);
      } else if (idx === 5) { // Fuzil Pesado da loja
        box(0.12, 0.18, 0.6, 0, 0, 0);
        tube(0.032, 0.4, 0, 0.04, -0.5);
        box(0.1, 0.24, 0.14, 0, -0.19, -0.05, dark2);
        box(0.09, 0.2, 0.1, 0, -0.16, 0.18, dark, 0.3);
        box(0.1, 0.14, 0.22, 0, -0.01, 0.38, dark);
        box(0.05, 0.1, 0.1, 0, 0.15, -0.1, dark);
        box(0.115, 0.03, 0.3, 0, -0.05, -0.05, accent);
        box(0.09, 0.09, 0.14, 0.01, -0.11, -0.34, handMat);
      } else if (idx === 6) { // Lança-Granadas da loja: tubo grosso
        tube(0.075, 0.55, 0, 0.02, -0.3, dark);
        tube(0.088, 0.1, 0, 0.02, -0.58, dark2);
        box(0.1, 0.12, 0.24, 0, -0.02, 0.12);
        box(0.08, 0.2, 0.1, 0, -0.16, 0.1, dark, 0.3);
        box(0.09, 0.13, 0.2, 0, 0, 0.32, dark);
        box(0.04, 0.08, 0.04, 0, 0.13, -0.3, dark2);
        box(0.09, 0.09, 0.14, 0.01, -0.08, -0.3, handMat);
      } else { // Rifle de assalto
        box(0.11, 0.16, 0.52, 0, 0, 0);
        tube(0.028, 0.34, 0, 0.03, -0.42);
        box(0.09, 0.1, 0.26, 0, 0.01, -0.3, dark2);
        box(0.08, 0.22, 0.11, 0, -0.17, -0.05, dark2, 0.25);
        box(0.09, 0.2, 0.1, 0, -0.15, 0.16, dark, 0.35);
        box(0.09, 0.13, 0.2, 0, -0.01, 0.34, dark);
        box(0.05, 0.09, 0.12, 0, 0.13, -0.08, dark);
        box(0.02, 0.02, 0.02, 0, 0.135, -0.08, new THREE.MeshStandardMaterial({ color: 0x110000, emissive: 0xff2a1a, emissiveIntensity: 3 }));
        box(0.115, 0.03, 0.3, 0, -0.05, -0.05, accent);
        box(0.09, 0.09, 0.14, 0.01, -0.1, -0.3, handMat);
      }
      muzzle = new THREE.Object3D();
      var muzzleZ = idx === 0 ? -0.42 : (idx === 3 ? -0.9 : (idx === 4 ? -0.56 : (idx === 5 ? -0.74 : (idx === 6 ? -0.66 : -0.66))));
      muzzle.position.set(0, 0.03, muzzleZ);
      gunGrp.add(muzzle);
      flash = new THREE.Mesh(new THREE.PlaneGeometry(idx === 2 ? 0.46 : 0.3, idx === 2 ? 0.46 : 0.3),
        new THREE.MeshBasicMaterial({ color: 0xffcf6e, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
      flash.position.copy(muzzle.position); gunGrp.add(flash);
      gunGrp.position.set(0.27, -0.25, -0.55);
      fitGunToScreen();
    }
    buildGunModel(curWeapon);
    camera.add(gunGrp);
    function nextWeaponIdx(dir) {
      var n = curWeapon;
      for (var i = 0; i < WEAPONS.length; i++) {
        n = (n + dir + WEAPONS.length) % WEAPONS.length;
        if (!weaponLocked(n)) return n;
      }
      return curWeapon;
    }
    function switchWeapon(idx, silent) {
      if (idx === curWeapon || idx < 0 || idx >= WEAPONS.length) return;
      if (weaponLocked(idx)) {
        if (state === 'playing') { centerMsg(WEAPONS[idx].name.toUpperCase() + ' BLOQUEADA — COMPRE NA LOJA DO MENU', 1.5); tone(170, 110, 0.1, 'square', 0.18); }
        return;
      }
      if (state === 'playing' && !player.alive) return;
      syncAmmoMirror();
      curWeapon = idx;
      player.reloading = false; firing = false;
      switchT = 0.38;
      buildGunModel(idx);
      syncAmmoMirror();
      if (!silent) { tone(420, 260, 0.06, 'square', 0.2); tone(760, 520, 0.06, 'square', 0.2, 0.07); }
      renderWeaponBar(); updateHUD();
      if (state === 'playing') centerMsg(WEAPONS[idx].name.toUpperCase(), 0.9);
    }
    var GUN_Y = -0.25, GUN_X = 0.27;
    function fitGunToScreen() {
      var a = window.innerWidth / window.innerHeight;
      // On narrow (portrait) screens the horizontal FOV shrinks: pull the gun inboard.
      GUN_X = a >= 1.2 ? 0.27 : (a >= 0.8 ? 0.21 : 0.155);
      gunGrp.position.x = GUN_X;
      GUN_Y = a < 0.8 ? -0.21 : -0.25;
      gunGrp.position.y = GUN_Y;
    }
    window.addEventListener('resize', fitGunToScreen);
    var flashLight = new THREE.PointLight(0xffb35e, 0, 9);
    scene.add(flashLight);
    var gunKick = 0, bobPhase = 0;

    /* ============================== HUD HELPERS ============================== */
    var $ = function (id) { return document.getElementById(id); };
    var hudEl = $('hud'), hpNum = $('hpNum'), hpBar = $('hpBar'), shieldNum = $('shieldNum'), shieldBar = $('shieldBar'), ammoNum = $('ammoNum'),
      ammoRes = $('ammoRes'), reloadHint = $('reloadHint'), timerEl = $('timer'),
      myKillsEl = $('myKills'), leadKillsEl = $('leadKills'), feedEl = $('killfeed'),
      crossEl = $('cross'), hitEl = $('hitmark'), vinEl = $('dmgVin'), dirEl = $('dmgDir'),
      centerMsgEl = $('centerMsg');
    var hitT = 0, vinT = 0, dirT = 0, centerMsgT = 0;
    function centerMsg(txt, dur) {
      centerMsgEl.textContent = txt; centerMsgEl.style.opacity = 1;
      centerMsgT = dur || 1.6;
    }
    function killFeed(killer, victim, headshot) {
      var div = document.createElement('div');
      div.className = 'kf';
      div.innerHTML = '<b class="k"></b> ▸ <b class="v"></b>' + (headshot ? ' <span style="color:#ff5252">HEADSHOT</span>' : '');
      div.querySelector('.k').textContent = killer;
      div.querySelector('.v').textContent = victim;
      feedEl.prepend(div);
      while (feedEl.children.length > 5) feedEl.removeChild(feedEl.lastChild);
      setTimeout(function () { div.classList.add('out'); }, 3400);
      setTimeout(function () { if (div.parentNode) div.parentNode.removeChild(div); }, 4000);
    }
    function sortedScores() {
      return entities.slice().sort(function (a, b) { return b.kills - a.kills || a.deaths - b.deaths; });
    }
    function renderBoard(tbody) {
      tbody.innerHTML = '';
      sortedScores().forEach(function (e) {
        var tr = document.createElement('tr');
        if (e.isPlayer) tr.className = 'me';
        var td1 = document.createElement('td'); td1.textContent = e.name;
        var td2 = document.createElement('td'); td2.textContent = e.kills;
        var td3 = document.createElement('td'); td3.textContent = e.deaths;
        tr.appendChild(td1); tr.appendChild(td2); tr.appendChild(td3);
        tbody.appendChild(tr);
      });
    }
    function renderWeaponBar() {
      var bar = $('weaponBar'); if (!bar) return;
      bar.innerHTML = '';
      WEAPONS.forEach(function (w, i) {
        if (weaponLocked(i)) return; // armas da loja só aparecem depois de compradas
        var s = player.weapons[i];
        var b = document.createElement('button');
        b.type = 'button'; b.className = 'wslot' + (i === curWeapon ? ' active' : '') + (switchT > 0 && i === curWeapon ? ' switching' : '');
        b.setAttribute('aria-label', 'Trocar para ' + w.name);
        b.innerHTML = '<span class="wk">TECLA ' + w.key + '</span><span class="wn"></span><span class="wa">' + s.ammo + ' / ' + s.reserve + '</span>';
        b.querySelector('.wn').textContent = w.short;
        b.addEventListener('click', function () { audioInit(); switchWeapon(i); });
        bar.appendChild(b);
      });
      var wn = $('weaponName'); if (wn) wn.textContent = curW().name.toUpperCase() + (switchT > 0 ? ' — TROCANDO…' : '');
    }
    function zoneFor(x, z) {
      if (currentMap === 'forest') {
        var pdx = x - forestData.pond.x, pdz = z - forestData.pond.z;
        if (pdx * pdx + pdz * pdz < 900) return 'Lago Selvagem';
        if (Math.abs(x) < 36 && Math.abs(z) < 36) return 'Clareira Central';
        if (x < 0 && z < 0) return 'Bosque Noroeste';
        if (x >= 0 && z < 0) return 'Mata Nordeste';
        if (x < 0 && z >= 0) return 'Trilha do Sul';
        return 'Lago Selvagem';
      }
      if (Math.abs(x) < 34 && Math.abs(z) < 34) return 'Setor Central';
      if (x < 0 && z < 0) return 'Bairro Alto';
      if (x >= 0 && z < 0) return 'Distrito Norte';
      if (x < 0 && z >= 0) return 'Zona Sul';
      return 'Porto Leste';
    }
    function updateHUD() {
      syncAmmoMirror();
      syncCreditsUI();
      hpNum.textContent = Math.max(0, Math.ceil(player.hp));
      hpNum.className = player.hp <= 30 ? 'low' : '';
      hpBar.style.width = Math.max(0, player.hp / player.maxHp * 100) + '%';
      hpBar.className = player.hp <= 30 ? 'low' : '';
      hpBar.id = 'hpBar';
      // Escudo fica logo acima da vida: número e barra azul.
      var shCap = Math.max(player.maxShield, player.shieldHp);
      shieldNum.textContent = Math.max(0, Math.ceil(player.shieldHp));
      shieldBar.style.width = (shCap > 0 ? Math.max(0, player.shieldHp) / shCap * 100 : 0) + '%';
      ammoNum.textContent = player.ammo;
      ammoNum.className = player.ammo === 0 ? 'empty' : (player.ammo <= Math.ceil(curW().mag / 4) ? 'low' : '');
      ammoRes.textContent = '/ ' + player.reserve;
      var zn = $('zoneName'); if (zn) zn.textContent = zoneFor(player.pos.x, player.pos.z);
      reloadHint.textContent = switchT > 0 ? 'TROCANDO DE ARMA…' : (player.reloading ? 'RECARREGANDO…' : (player.ammo === 0 ? (player.reserve > 0 ? 'R — RECARREGAR' : 'SEM MUNIÇÃO — TROQUE DE ARMA (1–4) OU ACHE UMA CAIXA') : (player.ammo <= Math.ceil(curW().mag / 4) && player.reserve > 0 ? 'R — RECARREGAR' : '')));
      var msEl = $('moveState');
      if (msEl) {
        var msTxt = dashingNow ? 'IMPULSO!' : (slidingNow ? 'DESLIZANDO' : (!player.grounded ? (wallJumpReady ? 'PAREDE! ESPAÇO = 2º PULO' : 'NO AR') : (player.crouching ? 'AGACHADO' : (sprintingNow ? 'CORRENDO' : (playerSpeedNow > 0.4 ? 'ANDANDO' : 'PARADO')))));
        msEl.textContent = msTxt + ' · ' + Math.round(playerSpeedNow * 3.6) + ' km/h';
        msEl.className = (dashingNow || slidingNow || (!player.grounded && wallJumpReady)) ? 'sliding' : '';
      }
      updatePowerHUD();
      var lead = sortedScores()[0];
      myKillsEl.textContent = player.kills;
      leadKillsEl.textContent = lead.kills + (lead.isPlayer ? ' (você)' : ' · ' + lead.name);
      var t = Math.max(0, Math.ceil(matchTime));
      timerEl.textContent = Math.floor(t / 60) + ':' + ('0' + (t % 60)).slice(-2);
      timerEl.className = matchTime <= 30 ? 'low' : '';
    }

    /* ============================== COMBAT ============================== */
    var _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
    function eyePos(e) {
      if (e.isPlayer) return _v1.set(e.pos.x, e.pos.y + EYE, e.pos.z);
      return _v1.set(e.pos.x, 1.5, e.pos.z);
    }
    function damageEntity(victim, dmg, attacker, headshot, hitPoint) {
      if (!victim.alive || state !== 'playing') return;
      // Escudo do jogador absorve o dano primeiro (o base e o dos poderes).
      if (victim.isPlayer && victim.shieldHp > 0) {
        victim.lastHurt = matchClock;
        var absorbed = Math.min(victim.shieldHp, dmg);
        victim.shieldHp -= absorbed; dmg -= absorbed;
        spawnParticles(victim.pos.x, victim.pos.y + 1.2, victim.pos.z, ELEMENTS[selElement].color, 5, 1.6);
        tone(1500, 950, 0.05, 'sine', 0.09);
        if (dmg <= 0) { updateHUD(); return; }
      }
      victim.hp -= dmg;
      // Acertar inimigos enche a energia elemental do jogador.
      if (attacker && attacker.isPlayer && !victim.isPlayer) addEnergy(dmg * 0.12);
      victim.lastHurt = matchClock;
      if (hitPoint) spawnParticles(hitPoint.x, hitPoint.y, hitPoint.z, victim.isPlayer ? 0xff4040 : 0xffcf5e, victim.isPlayer ? 6 : 9, 2.6);
      if (!victim.isPlayer) {
        drawHpBar(victim.hpBar, victim.hp / victim.maxHp);
        victim.grp.children.forEach(function (ch) {
          if (ch.material && ch.material.emissive) { ch.userData.flashT = 0.12; }
        });
        if (attacker && attacker !== victim) { victim.target = attacker; victim.reactT = Math.min(victim.reactT, 0.15); }
      } else {
        vinT = 0.55; sfxHurt();
        if (attacker) {
          var ang = Math.atan2(attacker.pos.x - victim.pos.x, -(attacker.pos.z - victim.pos.z));
          var rel = ang - victim.yaw;
          dirEl.style.transform = 'rotate(' + (-rel * 180 / Math.PI) + 'deg)';
          dirEl.style.opacity = 1; dirT = 0.9;
        }
        if (!REDUCED) gunKick = Math.min(1, gunKick + 0.4);
      }
      if (victim.hp <= 0) killEntity(victim, attacker, headshot);
    }
    function killEntity(victim, attacker, headshot) {
      victim.hp = 0; victim.alive = false; victim.deaths++;
      if (attacker && attacker !== victim) attacker.kills++;
      killFeed(attacker ? attacker.name : '—', victim.name, headshot);
      if (!victim.isPlayer) {
        victim.deathT = 0; victim.respawnT = 3;
        spawnParticles(victim.pos.x, 1.2, victim.pos.z, 0xff5040, 22, 4);
      }
      if (attacker && attacker.isPlayer) {
        sfxKill();
        addEnergy(22);
        addCredits(headshot ? 170 : 120, headshot ? 'HEADSHOT' : 'ABATE');
        hitEl.classList.add('kill'); hitT = 0.25;
        centerMsg(headshot ? 'HEADSHOT!' : 'ABATE CONFIRMADO', 1.1);
      }
      if (victim.isPlayer) {
        player.respawnT = 2.2; player.killerName = attacker ? attacker.name : 'alguém';
        $('deathText').textContent = 'Eliminado por ' + player.killerName + '.';
        $('deathScreen').classList.remove('hidden');
      }
      checkWin();
    }
    function checkWin() {
      if (state !== 'playing') return;
      var lead = sortedScores()[0];
      if (lead.kills >= WIN_KILLS) endMatch(lead);
    }
    function respawnPlayer() {
      var sp = randomStreetPoint(35);
      player.pos.set(sp.x, 0, sp.z);
      player.hp = player.maxHp; player.alive = true; player.vy = 0;
      player.reloading = false;
      player.weapons.forEach(function (s, i) { if (s.ammo + s.reserve < WEAPONS[i].mag) { s.ammo = WEAPONS[i].mag; s.reserve = Math.max(s.reserve, Math.floor(WEAPONS[i].reserve / 2)); } });
      syncAmmoMirror(); renderWeaponBar();
      player.velX = 0; player.velZ = 0; sliding = false; landDip = 0; lastWallJumpId = -2;
      player.shieldHp = player.maxShield; player.shieldT = 0; player.healT = 0; player.glideT = 0; player.auraDps = 0; player.auraSlow = 0;
      setLook(Math.atan2(-sp.x, -sp.z) + Math.PI, 0);
      $('deathScreen').classList.add('hidden');
    }
    function respawnBot(bot) {
      var sp = randomStreetPoint(30);
      bot.pos.set(sp.x, 0, sp.z);
      bot.hp = bot.maxHp; bot.alive = true; bot.wp = null; bot.target = null;
      bot.burnT = 0; bot.slowT = 0; bot.slowF = 0; bot.freezeT = 0; bot.stunT = 0; bot.powerT = 5 + Math.random() * 5;
      bot.grp.rotation.x = 0; bot.grp.visible = true;
      bot.grp.position.copy(bot.pos);
      drawHpBar(bot.hpBar, 1);
    }

    // Player shooting (hitscan) — stats come from the current weapon
    function playerShoot(now) {
      if (player.reloading || !player.alive || switchT > 0) return;
      syncAmmoMirror();
      if (player.ammo <= 0) { sfxEmpty(); player.lastShot = now; startReload(); return; }
      var w = curW();
      var st = player.weapons[curWeapon];
      st.ammo--; syncAmmoMirror();
      player.lastShot = now;
      sfxShot(curWeapon === 2 ? 0.85 : (curWeapon === 3 ? 0.8 : 0.5));
      if (curWeapon === 2 || curWeapon === 3) noiseBurst(0.16, 0.4, 900);
      flash.material.opacity = 0.95; flash.rotation.z = Math.random() * 3;
      var kickAmt = curWeapon === 2 ? 1 : (curWeapon === 3 ? 0.9 : (curWeapon === 0 ? 0.35 : 0.55));
      gunKick = Math.min(1, gunKick + (REDUCED ? 0.15 : kickAmt));
      var recoil = REDUCED ? 0.0015 : (curWeapon === 3 ? 0.016 : (curWeapon === 2 ? 0.01 : 0.004));
      player.pitch += recoil; pitchTarget = Math.min(1.35, pitchTarget + recoil);
      var baseDir = new THREE.Vector3();
      camera.getWorldDirection(baseDir);
      var spread = aiming ? w.spread * 0.3 : w.spread;
      if (sprintingNow) spread += 0.006;
      if (moveMag > 0.3 && !aiming) spread += 0.004;
      if (slidingNow) spread += 0.012;
      else if (player.crouching && player.grounded) spread *= 0.65;
      var o = eyePos(player).clone();
      if (w.explosive) { // Lança-Granadas da loja: projétil em arco que explode em área
        spawnProj({ pos: o.clone().addScaledVector(baseDir, 0.8), vel: baseDir.clone().multiplyScalar(42),
          dmg: w.dmg, radius: 3.8, el: selElement, mine: true, src: player, color: 0xffb020, trail: 0xffcf6e, grav: 10, scale: 1.6 });
        noiseBurst(0.22, 0.5, 650); tone(110, 45, 0.25, 'sine', 0.4);
        renderWeaponBar(); updateHUD();
        if (st.ammo === 0 && st.reserve > 0) startReload();
        return;
      }
      for (var p = 0; p < w.pellets; p++) {
        var dir = baseDir.clone();
        dir.x += (Math.random() - 0.5) * spread * 2; dir.y += (Math.random() - 0.5) * spread * 2; dir.z += (Math.random() - 0.5) * spread * 2;
        dir.normalize();
        fireHitscan(player, o, dir, true, w);
      }
      renderWeaponBar(); updateHUD();
      if (st.ammo === 0 && st.reserve > 0) startReload();
    }
    function fireHitscan(shooter, origin, dir, mine, weapon) {
      var maxDist = 220;
      var wallT = rayColliders(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, maxDist);
      var bestT = wallT, bestEnt = null, bestHead = false;
      entities.forEach(function (e) {
        if (e === shooter || !e.alive) return;
        var cx = e.pos.x, cz = e.pos.z;
        // torso sphere
        var ty = e.isPlayer ? e.pos.y + 1.15 : e.pos.y + 1.12;
        var t = raySphere(origin, dir, cx, ty, cz, 0.58);
        var head = false;
        var th = raySphere(origin, dir, cx, e.isPlayer ? e.pos.y + 1.62 : e.pos.y + 1.72, cz, 0.3);
        if (th !== null && (t === null || th < t)) { t = th; head = true; }
        if (t !== null && t < bestT) { bestT = t; bestEnt = e; bestHead = head; }
      });
      var end = origin.clone().addScaledVector(dir, Math.min(bestT, maxDist));
      // muzzle world pos for tracer start
      var start;
      if (mine) { muzzle.getWorldPosition(_v3); start = _v3.clone(); flashLight.position.copy(end); flashLight.intensity = 2.4; }
      else {
        start = origin.clone(); start.y -= 0.15; start.addScaledVector(dir, 0.8);
        _v2.copy(end); flashLight.position.copy(_v2); flashLight.intensity = 1.2;
      }
      spawnTracer(start, end, mine);
      if (bestEnt) {
        var dist = bestT;
        var dmg = weapon ? (bestHead ? weapon.dmgHead : weapon.dmg) : (bestHead ? 55 : 26);
        var fallFrom = weapon ? weapon.falloffFrom : 45;
        if (dist > fallFrom) dmg = Math.max(4, dmg - (dist - fallFrom) * (weapon && weapon.pellets > 1 ? 0.9 : 0.25));
        if (mine) { sfxHit(); hitEl.classList.remove('kill'); hitT = 0.16; }
        damageEntity(bestEnt, dmg, shooter, bestHead, end);
      } else if (bestT < maxDist) {
        spawnParticles(end.x, end.y, end.z, 0xcfd6e4, 5, 1.6);
      }
    }
    function raySphere(o, d, cx, cy, cz, r) {
      var ox = cx - o.x, oy = cy - o.y, oz = cz - o.z;
      var tca = ox * d.x + oy * d.y + oz * d.z;
      if (tca < 0) return null;
      var d2 = ox * ox + oy * oy + oz * oz - tca * tca;
      var r2 = r * r;
      if (d2 > r2) return null;
      return tca - Math.sqrt(r2 - d2);
    }
    function startReload() {
      syncAmmoMirror();
      var w = curW(), st = player.weapons[curWeapon];
      if (player.reloading || switchT > 0 || st.ammo >= w.mag || st.reserve <= 0) return;
      player.reloading = true; player.reloadT = w.reload * reloadMul; player.reloadDur = w.reload * reloadMul;
      sfxReload(); updateHUD();
    }

    /* ============================== INPUT ============================== */
    var keys = {}, firing = false, aiming = false, moveMag = 0, sprintingNow = false, semiLatch = false;
    // Movimento estilo CS: deslize, bunny hop e strafe no ar
    var sliding = false, slideT = 0, slideCoolT = 0, slideSfxT = 0;
    var prevCrouchHeld = false, touchCrouch = false;
    var landDip = 0, camRoll = 0, slidingNow = false, playerSpeedNow = 0;
    // Impulso (dash): toque duplo numa direção ou botão IMPULSO no celular.
    var dashT = 0, dashVX = 0, dashVZ = 0, dashCoolT = 0, dashRollSide = 0, dashingNow = false;
    var lastTapDir = '', lastTapT = -9;
    // Pulo de altura variável: segurar o Espaço sobe mais; soltar cedo corta.
    var jumpHeld = false, jumpCut = true;
    var stepSndT = 0;
    var isTouch = false;
    // Mouse / keyboard settings (this session only)
    var mouseSens = 1.0, invertY = false, lookSmooth = true;
    var jumpBufferT = 0, coyoteT = 0;
    // Pulo na parede: o segundo pulo só existe encostado numa parede, no ar.
    var wallJumpNormal = null, wallJumpId = -1, lastWallJumpId = -2, wallJumpReady = false;
    var wallKickT = 0, wallKickSide = 0;
    function fmtSens(v) { return v.toFixed(2).replace('.', ',') + '×'; }
    function syncSettingsUI() {
      [['sensRange', 'sensVal', 'invertBtn', 'smoothBtn'],
       ['sensRange2', 'sensVal2', 'invertBtn2', 'smoothBtn2']].forEach(function (ids) {
        var r = $(ids[0]), v = $(ids[1]), ib = $(ids[2]), sb = $(ids[3]);
        if (r) r.value = Math.round(mouseSens * 100);
        if (v) v.textContent = fmtSens(mouseSens);
        if (ib) ib.innerHTML = 'Inverter mouse Y: <b>' + (invertY ? 'Sim' : 'Não') + '</b>';
        if (sb) sb.innerHTML = 'Suavização da mira: <b>' + (lookSmooth ? 'Sim' : 'Não') + '</b>';
      });
    }
    function bindSettings(rangeId, invertId, smoothId) {
      var r = $(rangeId);
      if (r) r.addEventListener('input', function () { mouseSens = parseInt(r.value, 10) / 100; syncSettingsUI(); });
      var ib = $(invertId);
      if (ib) ib.addEventListener('click', function () { invertY = !invertY; syncSettingsUI(); });
      var sb = $(smoothId);
      if (sb) sb.addEventListener('click', function () { lookSmooth = !lookSmooth; syncSettingsUI(); });
    }
    bindSettings('sensRange', 'invertBtn', 'smoothBtn');
    bindSettings('sensRange2', 'invertBtn2', 'smoothBtn2');
    syncSettingsUI();
    // Never leave a key "stuck" when focus, lock or visibility is lost mid-press.
    function clearKeys() {
      keys = {}; firing = false; aiming = false; jumpBufferT = 0; touchCrouch = false;
      jumpHeld = false; lastTapDir = '';
      if (typeof dragLook !== 'undefined') dragLook.on = false;
    }
    window.addEventListener('blur', clearKeys);
    document.addEventListener('visibilitychange', function () { if (document.hidden) clearKeys(); });
    window.addEventListener('touchstart', function () {
      if (!isTouch) { isTouch = true; document.body.classList.add('touch'); }
    }, { passive: true });
    var GAME_KEYS = ['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
    document.addEventListener('keydown', function (e) {
      if (GAME_KEYS.indexOf(e.code) !== -1) e.preventDefault();
      if (e.code === 'Tab') { $('board').classList.add('on'); renderBoard($('boardBody')); }
      var wasDown = !!keys[e.code];
      keys[e.code] = true;
      if (e.code === 'Space') jumpHeld = true;
      if (state === 'playing') {
        if (e.code === 'KeyR' && !e.repeat) startReload();
        if (!e.repeat && e.code.indexOf('Digit') === 0) { var dn = parseInt(e.code.slice(5), 10); if (dn >= 1 && dn <= WEAPONS.length) switchWeapon(dn - 1); }
        if (e.code === 'KeyQ' && !e.repeat) switchWeapon(nextWeaponIdx(-1));
        if (e.code === 'KeyE' && !e.repeat) switchWeapon(nextWeaponIdx(1));
        if (e.code === 'KeyM' && !e.repeat) toggleBigMap();
        if (e.code === 'KeyF' && !e.repeat) castPower(0);
        if (e.code === 'KeyG' && !e.repeat) castPower(1);
        if (e.code === 'KeyV' && !e.repeat) castPower(2);
        if (e.code === 'KeyB' && !e.repeat) castPower(3);
        if (e.code === 'KeyX' && !e.repeat) castPower(4);
        // Jump buffering: a press slightly before landing still jumps.
        if (e.code === 'Space' && !e.repeat) jumpBufferT = 0.13;
        // Toque duplo em W/A/S/D (ou nas setas) = impulso naquela direção.
        if (!e.repeat) {
          var tapDir = (e.code === 'KeyW' || e.code === 'ArrowUp') ? 'f' : (e.code === 'KeyS' || e.code === 'ArrowDown') ? 'b' : (e.code === 'KeyA' || e.code === 'ArrowLeft') ? 'l' : (e.code === 'KeyD' || e.code === 'ArrowRight') ? 'r' : '';
          if (tapDir) {
            var tapNow = performance.now() / 1000;
            if (lastTapDir === tapDir && tapNow - lastTapT < 0.30) { tryDash(tapDir); lastTapDir = ''; }
            else { lastTapDir = tapDir; lastTapT = tapNow; }
          }
        }
        if ((e.code === 'KeyP') && !e.repeat) pauseGame();
      } else if (state === 'paused' && e.code === 'KeyP' && !e.repeat) {
        resumeGame();
      }
      if (state === 'menu' && !wasDown && (e.code === 'Enter' || e.code === 'Space')) startMatch();
    });
    document.addEventListener('keyup', function (e) {
      keys[e.code] = false;
      if (e.code === 'Space') jumpHeld = false;
      if (e.code === 'Tab') $('board').classList.remove('on');
    });

    var locked = false;
    document.addEventListener('pointerlockchange', function () {
      locked = document.pointerLockElement === renderer.domElement;
      if (!locked && state === 'playing' && !isTouch && player.alive) pauseGame();
    });
    function tryLock() {
      try {
        var p = renderer.domElement.requestPointerLock();
        if (p && p.catch) p.catch(function () {});
      } catch (e) {}
    }
    document.addEventListener('mousemove', function (e) {
      if (state !== 'playing') return;
      if (locked) {
        var dx = Math.max(-70, Math.min(70, e.movementX || 0));
        var dy = Math.max(-70, Math.min(70, e.movementY || 0));
        var s = 0.0021 * mouseSens * (aiming ? (curWeapon === 3 ? 0.3 : 0.55) : 1);
        yawTarget -= dx * s;
        pitchTarget -= (invertY ? -dy : dy) * s;
        pitchTarget = Math.max(-1.35, Math.min(1.35, pitchTarget));
        if (!lookSmooth) { player.yaw = yawTarget; player.pitch = pitchTarget; }
      } else if (dragLook.on) {
        var ddx = e.clientX - dragLook.x, ddy = e.clientY - dragLook.y;
        var s2 = 0.0046 * mouseSens * (aiming ? (curWeapon === 3 ? 0.3 : 0.55) : 1);
        yawTarget -= ddx * s2;
        pitchTarget -= (invertY ? -ddy : ddy) * s2;
        pitchTarget = Math.max(-1.35, Math.min(1.35, pitchTarget));
        if (!lookSmooth) { player.yaw = yawTarget; player.pitch = pitchTarget; }
        dragLook.x = e.clientX; dragLook.y = e.clientY;
      }
    });
    var dragLook = { on: false, x: 0, y: 0 };
    renderer.domElement.addEventListener('mousedown', function (e) {
      audioInit();
      if (state === 'playing' && player.alive) {
        if (!locked && !isTouch) { dragLook.on = true; dragLook.x = e.clientX; dragLook.y = e.clientY; tryLock(); }
        if (e.button === 0) firing = true;
        if (e.button === 2) aiming = true;
      }
    });
    window.addEventListener('mouseup', function (e) {
      if (e.button === 0) firing = false;
      if (e.button === 2) aiming = false;
      dragLook.on = false;
    });
    window.addEventListener('mouseleave', function () { firing = false; });
    // Roda do mouse troca de arma (com trava para não pular várias de uma vez)
    var wheelLockT = 0;
    window.addEventListener('wheel', function (e) {
      if (state !== 'playing' || !player.alive) return;
      var now = performance.now() / 1000;
      if (now - wheelLockT < 0.22) return;
      wheelLockT = now;
      var dirW = e.deltaY > 0 ? 1 : -1;
      switchWeapon(nextWeaponIdx(dirW));
    }, { passive: true });
    renderer.domElement.addEventListener('contextmenu', function (e) { e.preventDefault(); });

    // Touch: look-drag on canvas + joystick + buttons
    var lookTouch = { id: null, x: 0, y: 0 };
    renderer.domElement.addEventListener('touchstart', function (e) {
      audioInit();
      for (var i = 0; i < e.changedTouches.length; i++) {
        var t = e.changedTouches[i];
        if (lookTouch.id === null && t.clientX > window.innerWidth * 0.4) {
          lookTouch.id = t.identifier; lookTouch.x = t.clientX; lookTouch.y = t.clientY;
        }
      }
      e.preventDefault();
    }, { passive: false });
    renderer.domElement.addEventListener('touchmove', function (e) {
      for (var i = 0; i < e.changedTouches.length; i++) {
        var t = e.changedTouches[i];
        if (t.identifier === lookTouch.id) {
          var tf = 0.0042 * mouseSens * (aiming ? (curWeapon === 3 ? 0.45 : 0.7) : 1);
          yawTarget -= (t.clientX - lookTouch.x) * tf;
          pitchTarget -= (invertY ? -(t.clientY - lookTouch.y) : (t.clientY - lookTouch.y)) * tf;
          pitchTarget = Math.max(-1.35, Math.min(1.35, pitchTarget));
          if (!lookSmooth) { player.yaw = yawTarget; player.pitch = pitchTarget; }
          lookTouch.x = t.clientX; lookTouch.y = t.clientY;
        }
      }
      e.preventDefault();
    }, { passive: false });
    renderer.domElement.addEventListener('touchend', function (e) {
      for (var i = 0; i < e.changedTouches.length; i++)
        if (e.changedTouches[i].identifier === lookTouch.id) lookTouch.id = null;
    });
    var stickVec = { x: 0, y: 0 };
    (function stick() {
      var el = $('stick'), knob = $('stickKnob'), id = null;
      function setKnob(dx, dy) { knob.style.transform = 'translate(calc(-50% + ' + dx + 'px), calc(-50% + ' + dy + 'px))'; }
      el.addEventListener('pointerdown', function (e) { id = e.pointerId; el.setPointerCapture(id); move(e); });
      el.addEventListener('pointermove', function (e) { if (e.pointerId === id) move(e); });
      function move(e) {
        var r = el.getBoundingClientRect();
        var dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
        var len = Math.sqrt(dx * dx + dy * dy), max = r.width / 2 - 8;
        if (len > max) { dx *= max / len; dy *= max / len; }
        setKnob(dx, dy);
        stickVec.x = dx / max; stickVec.y = dy / max;
      }
      function end(e) { if (e.pointerId === id) { id = null; stickVec.x = 0; stickVec.y = 0; setKnob(0, 0); } }
      el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
    })();
    function bindBtn(id, down, up) {
      var el = $(id);
      el.addEventListener('pointerdown', function (e) { e.preventDefault(); audioInit(); down(); });
      if (up) { el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); el.addEventListener('pointerleave', up); }
    }
    bindBtn('btnFire', function () { firing = true; }, function () { firing = false; });
    bindBtn('btnJump', function () { jumpPlayer(); }, function () { jumpHeld = false; });
    bindBtn('btnReload', function () { startReload(); });
    bindBtn('btnBoard', function () {
      var b = $('board');
      if (b.classList.contains('on')) b.classList.remove('on');
      else { renderBoard($('boardBody')); b.classList.add('on'); }
    });
    bindBtn('btnPause', function () { if (state === 'playing') pauseGame(); });
    bindBtn('btnMapT', function () { if (state === 'playing') toggleBigMap(); });
    bindBtn('btnWeaponT', function () { if (state === 'playing') switchWeapon(nextWeaponIdx(1)); });
    var aimBtnEl = $('btnAim');
    if (aimBtnEl) aimBtnEl.addEventListener('pointerdown', function (e) {
      e.preventDefault(); audioInit();
      if (state === 'playing' && player.alive) aiming = !aiming;
    });
    bindBtn('btnCrouch', function () { touchCrouch = true; }, function () { touchCrouch = false; });
    bindBtn('btnDash', function () { touchDash(); });

    function jumpPlayer() {
      // Touch button: buffer the jump, the player update executes it.
      if (state === 'playing' && player.alive) { jumpBufferT = 0.13; jumpHeld = true; }
    }
    function doJump() {
      // Pular no meio do deslize cancela o deslize e ainda ganha um empurrão.
      if (sliding) { sliding = false; slideCoolT = 0.25; player.velX *= 1.07; player.velZ *= 1.07; }
      player.vy = 8.3; player.grounded = false; coyoteT = 0; jumpBufferT = 0; jumpCut = false; sfxJump();
    }
    // Detecta se o jogador está encostado numa parede (prédio ou carro) no ar.
    // A parede precisa passar da altura dos pés — não vale pular de uma quina baixa.
    function detectWall() {
      wallJumpNormal = null; wallJumpId = -1; wallJumpReady = false;
      if (player.grounded || !player.alive) return;
      var reach = 0.34, best = Infinity;
      for (var i = 0; i < colliders.length; i++) {
        var c = colliders[i];
        if (c.h < player.pos.y + 0.5) continue;
        var nx = Math.max(c.x1, Math.min(player.pos.x, c.x2));
        var nz = Math.max(c.z1, Math.min(player.pos.z, c.z2));
        var dx = player.pos.x - nx, dz = player.pos.z - nz;
        var d = Math.sqrt(dx * dx + dz * dz);
        if (d < 0.6 + reach && d < best) {
          best = d; wallJumpId = i;
          if (d > 1e-4) wallJumpNormal = { x: dx / d, z: dz / d };
          else {
            var l = player.pos.x - c.x1, rr = c.x2 - player.pos.x, t = player.pos.z - c.z1, bb = c.z2 - player.pos.z;
            var m = Math.min(l, rr, t, bb);
            wallJumpNormal = m === l ? { x: -1, z: 0 } : m === rr ? { x: 1, z: 0 } : m === t ? { x: 0, z: -1 } : { x: 0, z: 1 };
          }
        }
      }
      // Um pulo por parede: a mesma parede só libera outro pulo depois de
      // pousar ou de encostar numa parede diferente (dá para alternar entre duas).
      wallJumpReady = !!wallJumpNormal && wallJumpId !== lastWallJumpId;
    }
    function doWallJump() {
      if (sliding) { sliding = false; slideCoolT = 0.25; }
      var n = wallJumpNormal;
      player.vy = 8.1; player.grounded = false;
      // Impulso para longe da parede, mantendo boa parte do embalo tangencial.
      var dot = player.velX * n.x + player.velZ * n.z;
      var tx = player.velX - dot * n.x, tz = player.velZ - dot * n.z;
      player.velX = tx * 0.85 + n.x * 6.6;
      player.velZ = tz * 0.85 + n.z * 6.6;
      lastWallJumpId = wallJumpId;
      jumpBufferT = 0; coyoteT = 0; jumpCut = false;
      // Câmera inclina para longe da parede no impulso.
      var rx = Math.cos(player.yaw), rz = -Math.sin(player.yaw);
      wallKickSide = n.x * rx + n.z * rz; wallKickT = 0.28;
      sfxJump(); noiseBurst(0.08, 0.15, 900);
      spawnParticles(player.pos.x - n.x * 0.55, player.pos.y + 0.45, player.pos.z - n.z * 0.55, 0xb9c0cc, 6, 1.8);
    }
    // Impulso (dash): arrancada curta e rápida na direção pedida, no chão ou
    // no ar, com 2,4s de recarga. Cancela o deslize — ótimo para esquivar,
    // fechar distância ou corrigir a rota no meio de um pulo.
    function doDash(dx, dz) {
      if (state !== 'playing' || !player.alive || dashCoolT > 0) return;
      var l = Math.sqrt(dx * dx + dz * dz) || 1; dx /= l; dz /= l;
      if (sliding) { sliding = false; slideCoolT = 0.2; }
      dashVX = dx * 17.5; dashVZ = dz * 17.5;
      player.velX = dashVX; player.velZ = dashVZ;
      dashT = 0.18; dashCoolT = 2.4;
      var rx2 = Math.cos(player.yaw), rz2 = -Math.sin(player.yaw);
      dashRollSide = dx * rx2 + dz * rz2;
      noiseBurst(0.22, 0.22, 1300); tone(280, 760, 0.16, 'sine', 0.12);
      spawnParticles(player.pos.x, player.pos.y + 0.8, player.pos.z, 0xcfd8e6, 8, 2.2);
    }
    function tryDash(dir) {
      var fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
      var rx = Math.cos(player.yaw), rz = -Math.sin(player.yaw);
      if (dir === 'f') doDash(fx, fz);
      else if (dir === 'b') doDash(-fx, -fz);
      else if (dir === 'l') doDash(-rx, -rz);
      else doDash(rx, rz);
    }
    function touchDash() {
      // Celular: impulso na direção do movimento atual (ou para onde olha).
      var sp = Math.sqrt(player.velX * player.velX + player.velZ * player.velZ);
      if (sp > 1) doDash(player.velX / sp, player.velZ / sp);
      else doDash(-Math.sin(player.yaw), -Math.cos(player.yaw));
    }
    // Aceleração no ar estilo CS: só dá para somar um pouco de velocidade na
    // direção da tecla, então strafar (A/D) virando a mira junto é o que faz
    // ganhar velocidade no ar — a base do bunny hop.
    function airAccelerate(wx, wz, wishSpeed, dt) {
      var proj = player.velX * wx + player.velZ * wz;
      var add = wishSpeed - proj;
      if (add <= 0) return;
      var gain = Math.min(3.4 * wishSpeed * dt, 2.2 - proj, add);
      if (gain <= 0) return;
      player.velX += wx * gain;
      player.velZ += wz * gain;
    }
    function startSlide(curSpeed) {
      sliding = true; slideT = 0.9; slideSfxT = 0;
      var sp = Math.min(13.5, Math.max(curSpeed * 1.08, 11.8));
      var inv = 1 / Math.max(0.001, curSpeed);
      player.velX *= inv * sp; player.velZ *= inv * sp;
      noiseBurst(0.18, 0.2, 600);
    }
    function endSlide() {
      if (sliding) { sliding = false; slideCoolT = 0.35; }
    }
    function updateSlide(dt, wx, wz) {
      slideT -= dt;
      var drag = Math.exp(-1.5 * dt);
      player.velX *= drag; player.velZ *= drag;
      // Dá para corrigir um pouco a direção do deslize com as teclas.
      if (moveMag > 0.1) {
        var cur = Math.atan2(player.velX, player.velZ), want = Math.atan2(wx, wz);
        var diff = want - cur;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        var turn = Math.max(-2.4 * dt, Math.min(2.4 * dt, diff));
        var sp2 = Math.sqrt(player.velX * player.velX + player.velZ * player.velZ);
        var na = cur + turn;
        player.velX = Math.sin(na) * sp2; player.velZ = Math.cos(na) * sp2;
      }
      slideSfxT -= dt;
      if (slideSfxT <= 0) {
        slideSfxT = 0.09;
        noiseBurst(0.07, 0.1, 480);
        spawnParticles(player.pos.x, 0.18, player.pos.z, 0x9aa0ad, 2, 1.1);
      }
      var sp3 = Math.sqrt(player.velX * player.velX + player.velZ * player.velZ);
      if (slideT <= 0 || sp3 < 3.1) endSlide();
    }

    /* ============================== BOT AI ============================== */
    function botShoot(bot, target) {
      var o = eyePos(bot).clone(); o.y = 1.42;
      var tp = target.isPlayer
        ? _v2.set(target.pos.x, target.pos.y + 1.15, target.pos.z).clone()
        : _v2.set(target.pos.x, 1.12, target.pos.z).clone();
      var dir = tp.sub(o);
      var dist = dir.length(); dir.normalize();
      var hitChance = (0.42 - dist * 0.0035) * bot.skill;
      if (target.isPlayer && sprintingNow) hitChance -= 0.07;
      if (target.isPlayer && slidingNow) hitChance -= 0.08;
      if (target.isPlayer && dashingNow) hitChance -= 0.09;
      hitChance = Math.max(0.07, Math.min(0.45, hitChance));
      var vol = Math.max(0.05, 0.4 - dist * 0.006);
      sfxShot(vol);
      if (Math.random() < hitChance) {
        fireHitscan(bot, o, dir, false);
      } else {
        // miss: tracer passes near the target
        dir.x += (Math.random() - 0.5) * 0.09; dir.y += (Math.random() - 0.5) * 0.09; dir.z += (Math.random() - 0.5) * 0.09;
        dir.normalize();
        fireHitscan(bot, o, dir, false);
      }
      bot.lastShotAt = matchClock;
    }
    function updateBot(bot, dt) {
      var grp = bot.grp;
      // damage flash decay
      grp.children.forEach(function (ch) {
        if (ch.userData.flashT > 0) {
          ch.userData.flashT -= dt;
          if (ch.material && ch.material.emissive)
            ch.material.emissive.setRGB(ch.userData.flashT > 0 ? 0.75 : 0, 0.08, 0.06);
        }
      });
      if (!bot.alive) {
        bot.deathT += dt;
        if (bot.deathT < 0.45) grp.rotation.x = -Math.PI / 2 * (bot.deathT / 0.45);
        else if (bot.deathT > 1.2) grp.visible = false;
        bot.respawnT -= dt;
        if (bot.respawnT <= 0 && state === 'playing') respawnBot(bot);
        return;
      }
      // --- status elementais: queimadura, lentidão, congelamento, atordoamento
      if (bot.burnT > 0) {
        bot.burnT -= dt;
        bot.burnAcc += bot.burnDps * dt;
        if (bot.burnAcc >= 5) { var bdmg = Math.floor(bot.burnAcc); bot.burnAcc -= bdmg; damageEntity(bot, bdmg, bot.burnSrc, false, null); if (!bot.alive) return; }
        if (Math.random() < dt * 9) spawnParticles(bot.pos.x, 1.35, bot.pos.z, 0xff7a29, 1, 1.3);
      }
      if (bot.slowT > 0) { bot.slowT -= dt; if (bot.slowT <= 0) bot.slowF = 0; }
      var botSpdF = bot.slowT > 0 ? 1 - (bot.slowF || 0.4) : 1;
      var frozenNow = bot.freezeT > 0 || bot.stunT > 0;
      if (bot.freezeT > 0) bot.freezeT -= dt;
      if (bot.stunT > 0) bot.stunT -= dt;
      if (frozenNow) {
        grp.children.forEach(function (ch) { if (ch.material && ch.material.emissive) ch.material.emissive.setRGB(0.22, 0.5, 0.85); });
        bot.tintOn = true;
        grp.position.copy(bot.pos);
        return;
      }
      if (bot.slowT > 0) {
        grp.children.forEach(function (ch) { if (ch.material && ch.material.emissive) ch.material.emissive.setRGB(0.06, 0.22, 0.4); });
        bot.tintOn = true;
      } else if (bot.tintOn) {
        bot.tintOn = false;
        grp.children.forEach(function (ch) { if (ch.material && ch.material.emissive) ch.material.emissive.setRGB(0, 0.08, 0.06); });
      }
      // --- pick target: nearest visible opponent
      var bestTarget = null, bestDist = 58;
      entities.forEach(function (e) {
        if (e === bot || !e.alive) return;
        var dx = e.pos.x - bot.pos.x, dz = e.pos.z - bot.pos.z;
        var d = Math.sqrt(dx * dx + dz * dz);
        var lim = e.isPlayer ? bestDist + 6 : bestDist; // slight preference for the player
        if (d < lim && hasLOS(bot.pos.x, bot.pos.z, e.pos.x, e.pos.z)) { bestDist = d; bestTarget = e; }
      });
      if (bestTarget) { if (bot.target !== bestTarget) { bot.target = bestTarget; bot.reactT = 0.32 / bot.skill; } }
      else if (bot.target && !bot.target.alive) bot.target = null;

      var moveX = 0, moveZ = 0, speed = 4.3;
      if (bot.target && bot.target.alive) {
        var t = bot.target;
        var dx = t.pos.x - bot.pos.x, dz = t.pos.z - bot.pos.z;
        var dist = Math.sqrt(dx * dx + dz * dz);
        bot.yaw = Math.atan2(dx, dz);
        bot.reactT -= dt;
        // keep a fighting distance, strafe sideways
        bot.strafeT -= dt;
        if (bot.strafeT <= 0) { bot.strafeT = 1 + Math.random() * 1.6; bot.strafeDir = Math.random() < 0.5 ? -1 : 1; }
        var fwd = dist > 26 ? 1 : (dist < 11 ? -0.8 : 0);
        var sx = -dz / (dist || 1), sz = dx / (dist || 1);
        moveX = (dx / (dist || 1)) * fwd + sx * bot.strafeDir * 0.8;
        moveZ = (dz / (dist || 1)) * fwd + sz * bot.strafeDir * 0.8;
        speed = 4.9;
        // poder elemental do bot: projétil do elemento dele contra o jogador
        bot.powerT -= dt;
        if (bot.powerT <= 0 && t.isPlayer && dist > 9 && dist < 48) { botCastPower(bot, t); bot.powerT = 6.5 + Math.random() * 5; }
        // shooting bursts
        if (bot.reactT <= 0 && dist < 60 && hasLOS(bot.pos.x, bot.pos.z, t.pos.x, t.pos.z)) {
          if (bot.burstLeft > 0) {
            bot.burstT -= dt;
            if (bot.burstT <= 0) { botShoot(bot, t); bot.burstLeft--; bot.burstT = 0.13; }
          } else {
            bot.nextBurst -= dt;
            if (bot.nextBurst <= 0) { bot.burstLeft = 3 + Math.floor(Math.random() * 3); bot.nextBurst = (0.9 + Math.random() * 1.1) / bot.skill; }
          }
        }
      } else {
        // wander between waypoints
        bot.wpT -= dt;
        if (!bot.wp || bot.wpT <= 0) { var p = randomStreetPoint(0); bot.wp = p; bot.wpT = 14; }
        var wx = bot.wp.x - bot.pos.x, wz = bot.wp.z - bot.pos.z;
        var wd = Math.sqrt(wx * wx + wz * wz);
        if (wd < 2.5) { bot.wp = null; }
        else {
          bot.yaw = Math.atan2(wx, wz);
          moveX = wx / wd; moveZ = wz / wd;
        }
        // stuck detection
        bot.stuckT += dt;
        if (bot.stuckT > 1.2) {
          var moved = bot.pos.distanceTo(bot.lastPos);
          if (moved < 0.4) bot.wp = null;
          bot.lastPos.copy(bot.pos); bot.stuckT = 0;
        }
      }
      var ml = Math.sqrt(moveX * moveX + moveZ * moveZ);
      if (ml > 0.01) {
        moveX /= (ml || 1); moveZ /= (ml || 1);
        bot.pos.x += moveX * speed * botSpdF * dt;
        bot.pos.z += moveZ * speed * botSpdF * dt;
        collideCircle(bot.pos, 0.55);
        bot.walkPhase += dt * speed * 1.6;
      }
      grp.position.copy(bot.pos);
      grp.rotation.y = bot.yaw;
      var sw = Math.sin(bot.walkPhase) * 0.5;
      grp.userData.legL.rotation.x = ml > 0.01 ? sw : 0;
      grp.userData.legR.rotation.x = ml > 0.01 ? -sw : 0;
      grp.position.y = ml > 0.01 ? Math.abs(Math.sin(bot.walkPhase)) * 0.05 : 0;
    }

    /* ============================== PLAYER UPDATE ============================== */
    function updatePlayer(dt, now) {
      if (!player.alive) {
        player.respawnT -= dt;
        if (player.respawnT <= 0 && state === 'playing') respawnPlayer();
      }
      // poderes: recargas, energia passiva, cura, escudo, planeio e auras
      for (var ci = 0; ci < 5; ci++) if (pwrState.cds[ci] > 0) pwrState.cds[ci] -= dt;
      if (player.alive && state === 'playing') addEnergy(2.2 * dt);
      if (player.healT > 0) { player.healT -= dt; if (player.alive) player.hp = Math.min(player.maxHp, player.hp + 15 * dt); }
      if (player.glideT > 0) player.glideT -= dt;
      if (player.shieldT > 0) { player.shieldT -= dt; if (player.shieldT <= 0) { player.shieldHp = Math.min(player.shieldHp, player.maxShield); player.auraDps = 0; player.auraSlow = 0; } }
      if ((player.auraDps > 0 || player.auraSlow > 0) && player.alive && state === 'playing') {
        player.auraTick -= dt;
        if (player.auraTick <= 0) { player.auraTick = 0.5; auraPulse(); }
      }
      if (shieldMesh) {
        shieldMesh.visible = player.shieldT > 0 && player.alive;
        shieldMesh.position.set(player.pos.x, player.pos.y + 1.15, player.pos.z);
        shieldMesh.material.opacity = 0.10 + Math.min(0.12, player.shieldHp / 500);
      }
      // smooth look: ease the camera toward the mouse target (no jitter, no snaps)
      if (lookSmooth && !REDUCED) {
        var lk = 1 - Math.exp(-dt * 38);
        player.yaw += (yawTarget - player.yaw) * lk;
        player.pitch += (pitchTarget - player.pitch) * lk;
      } else { player.yaw = yawTarget; player.pitch = pitchTarget; }
      // movement input
      var ix = 0, iz = 0;
      if (state === 'playing' && player.alive) {
        if (keys['KeyW'] || keys['ArrowUp']) iz -= 1;
        if (keys['KeyS'] || keys['ArrowDown']) iz += 1;
        if (keys['KeyA'] || keys['ArrowLeft']) ix -= 1;
        if (keys['KeyD'] || keys['ArrowRight']) ix += 1;
        ix += stickVec.x; iz += stickVec.y;
      }
      var len = Math.sqrt(ix * ix + iz * iz);
      moveMag = Math.min(1, len);
      if (len > 1) { ix /= len; iz /= len; }
      // Movimento estilo CS: agachar a qualquer momento (inclusive no ar),
      // agachar correndo desliza, e o embalo se conserva no ar e no pouso.
      var crouchHeld = !!(keys['KeyC'] || keys['ControlLeft'] || keys['ControlRight'] || touchCrouch);
      var crouchEdge = crouchHeld && !prevCrouchHeld;
      prevCrouchHeld = crouchHeld;
      var preSpeed = Math.sqrt(player.velX * player.velX + player.velZ * player.velZ);
      slideCoolT = Math.max(0, slideCoolT - dt);
      if (crouchEdge && player.grounded && !sliding && slideCoolT <= 0 && preSpeed > 7.2 && player.alive && state === 'playing') startSlide(preSpeed);
      player.crouching = crouchHeld || sliding;
      var touchSprint = (Math.abs(stickVec.x) > 0.01 || Math.abs(stickVec.y) > 0.01) && len > 0.93;
      var wantSprint = ((keys['ShiftLeft'] || keys['ShiftRight']) || touchSprint) && moveMag > 0.1 && !player.crouching && !aiming && !sliding;
      sprintingNow = wantSprint;
      var speed = (player.crouching && player.grounded) ? 3.6 : (aiming ? 4.2 : (wantSprint ? 10.5 : 6.8));
      speed *= speedMul; // Botas Táticas da loja
      // forward/right vectors for the camera convention
      var fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
      var rx = Math.cos(player.yaw), rz = -Math.sin(player.yaw);
      var wx = fx * -iz + rx * ix, wz = fz * -iz + rz * ix;
      dashCoolT = Math.max(0, dashCoolT - dt);
      if (player.alive && state === 'playing') {
        if (dashT > 0) {
          // Durante o impulso a velocidade é a do impulso: nada de atrito.
          dashT -= dt;
          player.velX = dashVX; player.velZ = dashVZ;
          if (Math.random() < dt * 26) spawnParticles(player.pos.x, player.pos.y + 0.5, player.pos.z, 0xcfd8e6, 1, 0.9);
        } else if (!player.grounded) {
          // No ar não há freio: o embalo se conserva e o strafe ganha velocidade.
          if (moveMag > 0.05) airAccelerate(wx, wz, speed, dt);
          var airSp = Math.sqrt(player.velX * player.velX + player.velZ * player.velZ);
          if (airSp > 17) { var airDrag = Math.exp(-0.35 * dt); player.velX *= airDrag; player.velZ *= airDrag; }
        } else if (sliding) {
          updateSlide(dt, wx, wz);
        } else {
          // Chão: aceleração firme; com embalo extra (deslize/bunny hop) o
          // atrito é suave — e no frame em que o pulo bufferizado dispara o
          // atrito é zero, que é o que mantém o bunny hop vivo.
          var rate = jumpBufferT > 0 ? 0 : (preSpeed > speed + 0.05 ? 4.2 : 13);
          var blend = 1 - Math.exp(-rate * dt);
          player.velX += (wx * speed - player.velX) * blend;
          player.velZ += (wz * speed - player.velZ) * blend;
          if (moveMag < 0.05 && Math.abs(player.velX) < 0.04) player.velX = 0;
          if (moveMag < 0.05 && Math.abs(player.velZ) < 0.04) player.velZ = 0;
        }
        player.pos.x += player.velX * dt;
        player.pos.z += player.velZ * dt;
        collideCircle(player.pos, 0.6);
      } else { player.velX = 0; player.velZ = 0; sliding = false; dashT = 0; }
      var groundSpeed = Math.sqrt(player.velX * player.velX + player.velZ * player.velZ);
      playerSpeedNow = groundSpeed; slidingNow = sliding; dashingNow = dashT > 0;
      // jumping: buffered press + a short grace window after leaving the ground
      if (player.grounded) coyoteT = 0.11; else coyoteT -= dt;
      jumpBufferT -= dt;
      detectWall();
      if (jumpBufferT > 0 && player.alive && state === 'playing') {
        if (player.grounded || coyoteT > 0) doJump();
        // Segundo pulo: só encostado numa parede, com impulso para longe dela.
        else if (wallJumpReady) doWallJump();
      }
      var wasGrounded = player.grounded, fallV = player.vy;
      var prevFeetY = player.pos.y;
      // Pulo de altura variável: soltou o Espaço ainda subindo, o pulo corta.
      if (!player.grounded && !jumpCut && !jumpHeld && player.vy > 3.0) { player.vy *= 0.42; jumpCut = true; }
      player.vy -= 22 * (player.glideT > 0 ? 0.32 : 1) * dt;
      if (player.glideT > 0 && player.vy < -3.2) player.vy = -3.2;
      player.pos.y += player.vy * dt;
      // O chão pode ser o topo de um carro, pedra, tronco ou telhado.
      var groundY = supportHeight(player.pos.x, player.pos.z, prevFeetY, wasGrounded);
      if (player.grounded && groundY < player.pos.y - 0.03) player.grounded = false; // andou para fora da borda
      if (player.pos.y <= groundY) {
        player.pos.y = groundY; player.vy = 0; player.grounded = true;
        lastWallJumpId = -2; // pousou: o pulo na parede volta a valer em qualquer parede
        if (!wasGrounded && state === 'playing') {
          // Pouso: a câmera mergulha conforme a força da queda.
          landDip = Math.min(0.17, Math.abs(fallV) * 0.011);
          if (Math.abs(fallV) > 9) spawnParticles(player.pos.x, 0.2, player.pos.z, 0x8f96a3, 7, 1.6);
          // Pousar rápido segurando o agachar já emenda num deslize.
          if (crouchHeld && !sliding && slideCoolT <= 0 && groundSpeed > 7.2 && player.alive) startSlide(groundSpeed);
        }
      }
      // crouch: ease the eye height down/up
      var eyeTarget = sliding ? 0.92 : (player.crouching ? EYE_CROUCH : EYE);
      player.eyeH += (eyeTarget - player.eyeH) * (1 - Math.exp(-dt * 14));
      // field of view: slight kick when sprinting, tighter zoom when aiming
      var fovTarget = aiming ? curW().aimFov : (dashT > 0 ? 88 : (sliding ? 85 : 74 + Math.min(9, Math.max(0, groundSpeed - 6.8) * 0.85)));
      if (Math.abs(camera.fov - fovTarget) > 0.05) {
        camera.fov += (fovTarget - camera.fov) * (1 - Math.exp(-dt * 11));
        camera.updateProjectionMatrix();
      }
      var aimEl = $('aimHint'); if (aimEl) aimEl.style.opacity = aiming && player.alive && curWeapon !== 3 ? 1 : 0;
      // Luneta do Rifle de Precisão: overlay circular com retícula por cima da cena,
      // arma some da frente (é a visão de dentro da luneta) e a mira normal some junto.
      var scoped = aiming && curWeapon === 3 && player.alive && !bigMapOn;
      var scopeEl = $('scopeOverlay');
      if (scopeEl) {
        scopeEl.classList.toggle('on', !!scoped);
        if (scoped && !REDUCED) {
          var swayAmt = moveMag > 0.1 ? 3.4 : 1.1;
          scopeEl.style.setProperty('--swx', (Math.sin(now * 1.6) * swayAmt).toFixed(1) + 'px');
          scopeEl.style.setProperty('--swy', (Math.cos(now * 2.1) * swayAmt * 0.7).toFixed(1) + 'px');
        }
      }
      gunGrp.visible = !scoped;
      crossEl.style.opacity = scoped ? '0' : '1';
      var aimBtnSync = $('btnAim'); if (aimBtnSync) aimBtnSync.classList.toggle('aimOn', aiming);
      // head bob (driven by real ground speed, so it eases in and out)
      if (groundSpeed > 0.6 && player.grounded && !REDUCED) bobPhase += dt * groundSpeed * 1.35;
      var bobY = groundSpeed > 0.6 && player.grounded ? Math.sin(bobPhase * 2) * 0.035 * Math.min(1, groundSpeed / 6) : 0;
      landDip *= Math.exp(-9 * dt);
      // Passos: som ritmado pela velocidade real, mais baixo agachado.
      if (player.grounded && groundSpeed > 1.2 && player.alive && state === 'playing' && !REDUCED) {
        stepSndT -= dt * groundSpeed;
        if (stepSndT <= 0) { stepSndT = 3.3; noiseBurst(0.035, player.crouching ? 0.015 : 0.045, 520); }
      } else stepSndT = 0;
      camera.position.set(player.pos.x, player.pos.y + player.eyeH + bobY - landDip, player.pos.z);
      camera.rotation.y = player.yaw;
      camera.rotation.x = player.pitch;
      // Inclinação lateral: forte no deslize, leve ao strafar no ar, e um
      // tranco para longe da parede logo após o pulo nela.
      wallKickT = Math.max(0, wallKickT - dt);
      var rollTarget = (sliding ? 0.05 : ((!player.grounded && moveMag > 0.1) ? -ix * 0.014 : 0))
        + (dashT > 0 ? -dashRollSide * 0.055 : 0)
        + (wallKickT > 0 ? wallKickSide * 0.085 * (wallKickT / 0.28) : 0);
      camRoll += (rollTarget - camRoll) * (1 - Math.exp(-dt * 10));
      camera.rotation.z = REDUCED ? 0 : camRoll;
      // hurt shake
      if (vinT > 0 && !REDUCED) {
        camera.position.x += (Math.random() - 0.5) * 0.05;
        camera.position.y += (Math.random() - 0.5) * 0.05;
      }
      // firing (cadência e modo vêm da arma atual; pistola, escopeta e precisão são tiro a tiro)
      if (!firing) semiLatch = false;
      if (firing && state === 'playing' && player.alive && switchT <= 0 && now - player.lastShot >= curW().interval) {
        if (curW().auto || !semiLatch) { playerShoot(now); if (!curW().auto) semiLatch = true; }
      }
      // troca de arma: tempo de saque
      if (switchT > 0) switchT -= dt;
      // reload (por arma)
      if (player.reloading) {
        player.reloadT -= dt;
        if (player.reloadT <= 0) {
          var w2 = curW(), st2 = player.weapons[curWeapon];
          var need = w2.mag - st2.ammo, take = Math.min(need, st2.reserve);
          st2.ammo += take; st2.reserve -= take;
          player.reloading = false; syncAmmoMirror(); renderWeaponBar(); updateHUD();
        }
      }
      // gun animation
      gunKick = Math.max(0, gunKick - dt * 6);
      var reloadDip = player.reloading ? Math.sin(Math.min(1, 1 - player.reloadT / (player.reloadDur || 1.5)) * Math.PI) * 0.5 : 0;
      var switchDip = switchT > 0 ? Math.sin(Math.min(1, switchT / 0.38) * Math.PI) * 0.34 : 0;
      gunGrp.position.z = -0.55 + gunKick * 0.07;
      // Aiming pulls the gun to the centre of the screen, over the sight.
      var gunXTarget = aiming ? 0 : GUN_X;
      gunGrp.position.x += (gunXTarget - gunGrp.position.x) * (1 - Math.exp(-dt * 13));
      gunGrp.position.y = GUN_Y + (aiming ? 0.055 : 0) + (moveMag > 0.1 && player.grounded ? Math.abs(Math.sin(bobPhase * 2)) * 0.012 : 0) - reloadDip * 0.12 - switchDip * 0.22 - (sliding ? 0.05 : 0);
      gunGrp.rotation.x = gunKick * 0.09 - reloadDip * 0.7 - switchDip * 0.8 + (sliding ? 0.28 : 0);
      flash.material.opacity = Math.max(0, flash.material.opacity - dt * 16);
      flashLight.intensity = Math.max(0, flashLight.intensity - dt * 30);
      crossEl.style.setProperty('--sp', (3 + moveMag * 5 + gunKick * 6).toFixed(1) + 'px');
      // health regen after 6s without damage
      if (player.alive && player.hp > 0 && player.hp < player.maxHp && matchClock - player.lastHurt > 6) {
        player.hp = Math.min(player.maxHp, player.hp + 9 * dt);
        if (Math.floor(matchClock * 4) !== Math.floor((matchClock - dt) * 4)) updateHUD();
      }
      // escudo base regenera sozinho após 4s sem apanhar (o de poder, não)
      if (player.alive && player.shieldT <= 0 && player.shieldHp < player.maxShield && matchClock - player.lastHurt > 4) {
        player.shieldHp = Math.min(player.maxShield, player.shieldHp + 14 * dt);
      }
    }

    /* ============================== PICKUPS UPDATE ============================== */
    function updatePickups(dt) {
      pickups.forEach(function (pk) {
        if (!pk.active) {
          pk.timer -= dt;
          if (pk.timer <= 0) { pk.active = true; pk.grp.visible = true; }
          return;
        }
        pk.spin += dt * 1.6;
        pk.grp.rotation.y = pk.spin;
        pk.grp.position.y = 1.0 + Math.sin(matchClock * 2 + pk.spin) * 0.12;
        if (state === 'playing' && player.alive) {
          var dx = player.pos.x - pk.x, dz = player.pos.z - pk.z;
          if (dx * dx + dz * dz < 2.9) {
            if (pk.kind === 'health' && player.hp < player.maxHp) {
              player.hp = Math.min(player.maxHp, player.hp + 50);
              pk.active = false; pk.timer = 20; pk.grp.visible = false;
              sfxPickup(); centerMsg('+50 DE VIDA', 1.0); updateHUD();
            } else if (pk.kind === 'ammo') {
              var stA = player.weapons[curWeapon], wA = curW();
              if (stA.reserve < wA.maxReserve) {
                stA.reserve = Math.min(wA.maxReserve, stA.reserve + Math.max(12, Math.floor(wA.mag * 1.5)));
                syncAmmoMirror();
                pk.active = false; pk.timer = 20; pk.grp.visible = false;
                sfxPickup(); centerMsg('+ MUNIÇÃO DE ' + wA.short.toUpperCase(), 1.0); renderWeaponBar(); updateHUD();
              }
            }
          }
        }
      });
    }

    /* ============================== MAPA (minimapa + mapa grande) ============================== */
    var mm = $('minimap').getContext('2d');
    function drawMapOn(g, S, detailed) {
      var scale = S / (SPAN + 26);
      function mx(x) { return (x + HALF + 13) * scale; }
      function mz(z) { return (z + HALF + 13) * scale; }
      if (currentMap === 'forest') {
        g.fillStyle = '#22331a'; g.fillRect(0, 0, S, S);
        // trilhas de terra em cruz + clareira central
        g.fillStyle = '#5d4a2e';
        g.fillRect(mx(-5.5), 0, 11 * scale, S);
        g.fillRect(0, mz(-5.5), S, 11 * scale);
        g.beginPath(); g.arc(mx(0), mz(0), 24 * scale, 0, 7); g.fillStyle = '#6d5a36'; g.fill();
        // lago
        g.beginPath(); g.arc(mx(forestData.pond.x), mz(forestData.pond.z), forestData.pond.r * scale, 0, 7);
        g.fillStyle = '#2e6da8'; g.fill();
        // árvores (pontos verde-escuros) e pedras
        g.fillStyle = '#2f5523';
        forestData.trees.forEach(function (t) {
          g.beginPath(); g.arc(mx(t.x), mz(t.z), Math.max(1.6, 2.3 * scale * 2), 0, 7); g.fill();
        });
        g.fillStyle = '#8d9299';
        forestData.rocks.forEach(function (r) {
          g.beginPath(); g.arc(mx(r.x), mz(r.z), Math.max(1.4, r.s * scale * 1.6), 0, 7); g.fill();
        });
        // cabanas e torre de vigia
        g.fillStyle = '#a07a44';
        forestData.cabins.forEach(function (c) {
          g.fillRect(mx(c.x - 3.5), mz(c.z - 3), 7 * scale, 6 * scale);
        });
        g.fillRect(mx(forestData.tower.x - 2.2), mz(forestData.tower.z - 2.2), 4.4 * scale, 4.4 * scale);
        if (detailed) {
          g.fillStyle = 'rgba(233,246,225,0.8)';
          g.font = 'bold ' + Math.round(S * 0.032) + 'px Arial'; g.textAlign = 'center';
          g.fillText('BOSQUE NOROESTE', mx(-82), mz(-86));
          g.fillText('MATA NORDESTE', mx(82), mz(-86));
          g.fillText('CLAREIRA CENTRAL', mx(0), mz(4));
          g.fillText('TRILHA DO SUL', mx(-82), mz(92));
          g.fillText('LAGO SELVAGEM', mx(82), mz(92));
          g.fillStyle = '#ffb020'; g.font = 'bold ' + Math.round(S * 0.04) + 'px Arial';
          g.fillText('N ↑', S - S * 0.055, S * 0.055);
        }
      } else {
        g.fillStyle = '#22262e'; g.fillRect(0, 0, S, S);
        // ruas principais
        g.strokeStyle = 'rgba(255,255,255,0.07)'; g.lineWidth = Math.max(1, S * 0.004);
        for (var k = 0; k <= 5; k++) {
          g.beginPath(); g.moveTo(mx(streetCenter(k)), 0); g.lineTo(mx(streetCenter(k)), S); g.stroke();
          g.beginPath(); g.moveTo(0, mz(streetCenter(k))); g.lineTo(S, mz(streetCenter(k))); g.stroke();
        }
        g.fillStyle = '#3d434e';
        blockRects.forEach(function (b) {
          g.fillRect(mx(b.x - BLOCK / 2), mz(b.z - BLOCK / 2), BLOCK * scale, BLOCK * scale);
        });
        if (detailed) {
          g.fillStyle = 'rgba(233,237,246,0.75)';
          g.font = 'bold ' + Math.round(S * 0.032) + 'px Arial'; g.textAlign = 'center';
          g.fillText('BAIRRO ALTO', mx(-82), mz(-86));
          g.fillText('DISTRITO NORTE', mx(82), mz(-86));
          g.fillText('SETOR CENTRAL', mx(0), mz(4));
          g.fillText('ZONA SUL', mx(-82), mz(92));
          g.fillText('PORTO LESTE', mx(82), mz(92));
          g.fillStyle = '#ffb020'; g.font = 'bold ' + Math.round(S * 0.04) + 'px Arial';
          g.fillText('N ↑', S - S * 0.055, S * 0.055);
        }
      }
      pickups.forEach(function (pk) {
        if (!pk.active) return;
        g.fillStyle = pk.kind === 'health' ? '#57e389' : '#ffb020';
        var r = detailed ? 6 : 3;
        g.fillRect(mx(pk.x) - r, mz(pk.z) - r, r * 2, r * 2);
      });
      bots.forEach(function (b) {
        if (!b.alive) return;
        var recent = matchClock - b.lastShotAt < 1.6;
        if (!detailed && !recent) return; // no minimapa, só inimigo que atirou há pouco
        g.fillStyle = recent ? '#ff5252' : 'rgba(255,110,90,0.55)';
        g.beginPath(); g.arc(mx(b.pos.x), mz(b.pos.z), detailed ? 7 : 4, 0, 7); g.fill();
        if (detailed) { g.fillStyle = 'rgba(255,255,255,.85)'; g.font = 'bold ' + Math.round(S * 0.024) + 'px Arial'; g.textAlign = 'center'; g.fillText(b.name, mx(b.pos.x), mz(b.pos.z) - 11); }
      });
      if (window.netEnts) window.netEnts.forEach(function (b) {
        if (!b.alive) return;
        var recentN = matchClock - b.lastShotAt < 1.6;
        if (!detailed && !recentN) return;
        g.fillStyle = recentN ? '#ff5252' : 'rgba(255,110,90,0.55)';
        g.beginPath(); g.arc(mx(b.pos.x), mz(b.pos.z), detailed ? 7 : 4, 0, 7); g.fill();
        if (detailed) { g.fillStyle = 'rgba(255,255,255,.85)'; g.font = 'bold ' + Math.round(S * 0.024) + 'px Arial'; g.textAlign = 'center'; g.fillText(b.name, mx(b.pos.x), mz(b.pos.z) - 11); }
      });
      var px = mx(player.pos.x), py = mz(player.pos.z);
      g.save();
      g.translate(px, py);
      g.rotate(-player.yaw);
      g.fillStyle = '#ffffff';
      var a = detailed ? 1.7 : 1;
      g.beginPath(); g.moveTo(0, -8 * a); g.lineTo(5.5 * a, 6 * a); g.lineTo(0, 3 * a); g.lineTo(-5.5 * a, 6 * a); g.closePath(); g.fill();
      g.restore();
      if (detailed) { g.strokeStyle = 'rgba(255,176,32,.9)'; g.lineWidth = 2; g.beginPath(); g.arc(px, py, 15, 0, 7); g.stroke(); }
    }
    function drawMinimap() { drawMapOn(mm, 300, false); }
    var bigMapOn = false;
    function toggleBigMap(force) {
      bigMapOn = typeof force === 'boolean' ? force : !bigMapOn;
      $('fullMap').classList.toggle('on', bigMapOn);
      if (bigMapOn) drawMapOn($('bigMap').getContext('2d'), 640, true);
    }
    function drawMenuMap() {
      var c = $('menuMapCanvas'); if (!c) return;
      drawMapOn(c.getContext('2d'), 640, true);
    }

    /* ============================== PODERES: NÚCLEO E EFEITOS ============================== */
    var POWER_META = [
      { key: 'F', cost: 15, cd: 3 },
      { key: 'G', cost: 30, cd: 10 },
      { key: 'V', cost: 50, cd: 16 },
      { key: 'B', cost: 40, cd: 12 },
      { key: 'X', cost: 100, cd: 5 }
    ];
    var selElement = 0;
    var pwrState = { energy: 60, cds: [0, 0, 0, 0, 0] };
    function addEnergy(n) { pwrState.energy = Math.max(0, Math.min(100, pwrState.energy + n)); }

    // Bolha visual do escudo elemental ao redor do jogador
    var shieldMesh = new THREE.Mesh(new THREE.SphereGeometry(1.25, 20, 14),
      new THREE.MeshBasicMaterial({ color: 0xff7a29, transparent: true, opacity: 0.14, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    shieldMesh.visible = false;
    scene.add(shieldMesh);

    function sfxCast(elIdx, big) {
      if (elIdx === 0) { noiseBurst(0.25, big ? 0.5 : 0.3, 900); tone(300, 60, 0.3, 'sawtooth', 0.22); }
      else if (elIdx === 1) { tone(1400, 2400, 0.18, 'sine', 0.25); tone(900, 1800, 0.22, 'sine', 0.15, 0.05); }
      else if (elIdx === 2) { tone(180, 2400, 0.12, 'square', 0.2); noiseBurst(0.12, 0.25, 4000); }
      else if (elIdx === 3) { tone(500, 180, 0.3, 'sine', 0.3); noiseBurst(0.2, 0.2, 1200); }
      else if (elIdx === 4) { tone(90, 40, 0.35, 'sine', 0.5); noiseBurst(0.3, 0.35, 500); }
      else { noiseBurst(0.3, 0.25, 2600); tone(700, 1500, 0.25, 'sine', 0.15); }
      if (big) tone(70, 34, 0.6, 'sine', 0.5, 0.02);
    }
    function aimInfo(maxDist) {
      var o = eyePos(player).clone();
      var dir = new THREE.Vector3();
      camera.getWorldDirection(dir);
      var t = rayColliders(o.x, o.y, o.z, dir.x, dir.y, dir.z, maxDist);
      if (dir.y < -0.001) { var tg = -o.y / dir.y; if (tg > 0 && tg < t) t = tg; }
      if (!isFinite(t) || t > maxDist) t = maxDist;
      return { o: o, dir: dir, point: o.clone().addScaledVector(dir, t), dist: t };
    }
    function applyBurn(bot, dps, dur, src) { if (bot.burnT <= 0 || dps >= bot.burnDps) { bot.burnDps = dps; bot.burnSrc = src; } bot.burnT = Math.max(bot.burnT, dur); }
    function applySlow(bot, f, dur) { bot.slowF = Math.max(bot.slowT > 0 ? bot.slowF : 0, f); bot.slowT = Math.max(bot.slowT, dur); }
    function knockBot(bot, dx, dz, force) {
      var l = Math.sqrt(dx * dx + dz * dz) || 1;
      bot.pos.x += dx / l * force; bot.pos.z += dz / l * force;
      collideCircle(bot.pos, 0.55);
    }
    function shieldUp(hp, dur, auraDps, auraSlow) {
      player.shieldHp = Math.max(player.shieldHp, hp);
      player.shieldT = Math.max(player.shieldT, dur);
      player.auraDps = auraDps; player.auraSlow = auraSlow; player.auraTick = 0;
      shieldMesh.material.color.set(ELEMENTS[selElement].color);
    }
    function auraPulse() {
      bots.forEach(function (bot) {
        if (!bot.alive) return;
        var dx = bot.pos.x - player.pos.x, dz = bot.pos.z - player.pos.z;
        if (dx * dx + dz * dz < 8.4) {
          if (player.auraDps > 0) damageEntity(bot, player.auraDps * 0.5, player, false, null);
          if (player.auraSlow > 0) applySlow(bot, player.auraSlow, 0.7);
        }
      });
      spawnParticles(player.pos.x, 1, player.pos.z, ELEMENTS[selElement].color, 5, 1.8);
    }

    /* ----- ondas de choque, raios e efeitos agendados ----- */
    var waves = [], bolts = [], pendingFx = [];
    var waveGeo = new THREE.RingGeometry(0.86, 1, 48);
    function spawnWave(x, y, z, color, maxR, dur) {
      var m = new THREE.Mesh(waveGeo, new THREE.MeshBasicMaterial({ color: color, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
      m.rotation.x = -Math.PI / 2; m.position.set(x, y, z); scene.add(m);
      waves.push({ mesh: m, t: 0, dur: dur || 0.55, maxR: maxR });
    }
    function spawnBolt(x, y, z, color) {
      var pts = [];
      var px = x + (Math.random() - 0.5) * 6, pz = z + (Math.random() - 0.5) * 6, top = 42, segs = 7;
      for (var i = 0; i <= segs; i++) {
        var f = i / segs, jig = (i > 0 && i < segs) ? (Math.random() - 0.5) * 1.6 : 0, jig2 = (i > 0 && i < segs) ? (Math.random() - 0.5) * 1.6 : 0;
        pts.push(new THREE.Vector3(px + (x - px) * f + jig, top + (y - top) * f, pz + (z - pz) * f + jig2));
      }
      var line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: color || 0xcfe6ff, transparent: true, opacity: 1 }));
      scene.add(line);
      bolts.push({ line: line, ttl: 0.22 });
      spawnParticles(x, y + 0.4, z, 0xbfe0ff, 8, 2.4);
    }
    function updateFx(dt) {
      for (var i = waves.length - 1; i >= 0; i--) {
        var w = waves[i]; w.t += dt; var f = w.t / w.dur;
        if (f >= 1) { scene.remove(w.mesh); w.mesh.material.dispose(); waves.splice(i, 1); continue; }
        var s = 0.3 + f * w.maxR; w.mesh.scale.set(s, s, s); w.mesh.material.opacity = 0.85 * (1 - f);
      }
      for (var j = bolts.length - 1; j >= 0; j--) {
        var b = bolts[j]; b.ttl -= dt; b.line.material.opacity = Math.max(0, b.ttl / 0.22);
        if (b.ttl <= 0) { scene.remove(b.line); b.line.geometry.dispose(); b.line.material.dispose(); bolts.splice(j, 1); }
      }
      for (var k = pendingFx.length - 1; k >= 0; k--) {
        pendingFx[k].t -= dt;
        if (pendingFx[k].t <= 0) { var fn = pendingFx[k].fn; pendingFx.splice(k, 1); fn(); }
      }
      if (wallState) {
        wallState.t -= dt;
        wallState.mesh.material.opacity = wallState.t < 1.2 ? 0.3 + wallState.t * 0.45 : 0.92;
        if (wallState.t <= 0) clearWall();
      }
    }

    /* ----- explosões ----- */
    function explodeAt(x, y, z, radius, dmg, el, mine, src) {
      var elDef = ELEMENTS[el];
      spawnParticles(x, y, z, elDef.color, 26, 5.5);
      spawnParticles(x, y, z, elDef.color2, 14, 3.4);
      spawnWave(x, Math.max(0.25, y - 0.5), z, elDef.color, radius * 1.15, 0.5);
      flashLight.position.set(x, y + 1, z); flashLight.intensity = 3.2;
      noiseBurst(0.3, 0.4, 700); tone(120, 40, 0.3, 'sine', 0.4);
      var victims = mine ? bots : [player];
      victims.forEach(function (e) {
        if (!e.alive) return;
        var dx = e.pos.x - x, dz = e.pos.z - z, dy = (e.isPlayer ? e.pos.y + 1.1 : 1.1) - y;
        var d = Math.sqrt(dx * dx + dz * dz + dy * dy * 0.4);
        if (d < radius + 0.7) {
          var f = 1 - Math.max(0, d - 0.5) / (radius + 0.7) * 0.65;
          damageEntity(e, Math.round(dmg * f), src, false, new THREE.Vector3(e.pos.x, 1.2, e.pos.z));
          if (!e.isPlayer) { knockBot(e, dx, dz, 2.2 * f); if (el === 0) applyBurn(e, 6, 3, src); }
        }
      });
    }

    /* ----- projéteis elementais ----- */
    var projs = [];
    var projGeo = new THREE.SphereGeometry(0.22, 12, 10);
    function spawnProj(o) {
      var mesh = new THREE.Mesh(projGeo, new THREE.MeshBasicMaterial({ color: o.color }));
      mesh.position.copy(o.pos);
      if (o.scale) mesh.scale.setScalar(o.scale);
      scene.add(mesh);
      projs.push({ mesh: mesh, vel: o.vel, life: o.life || 4, dmg: o.dmg, radius: o.radius || 0,
        el: o.el, mine: !!o.mine, src: o.src || null, grav: o.grav || 0, onHit: o.onHit || null, trail: o.trail || o.color });
    }
    function projImpact(p, x, y, z) {
      if (p.radius > 0) explodeAt(x, y, z, p.radius, p.dmg, p.el, p.mine, p.src);
      else if (p.onHit) p.onHit(new THREE.Vector3(x, y, z), null);
      else spawnParticles(x, y, z, p.trail, 8, 2);
    }
    function updateProjs(dt) {
      for (var i = projs.length - 1; i >= 0; i--) {
        var p = projs[i];
        p.life -= dt;
        var prev = p.mesh.position.clone();
        if (p.grav) p.vel.y -= p.grav * dt;
        p.mesh.position.addScaledVector(p.vel, dt);
        var np = p.mesh.position;
        spawnParticles(np.x, np.y, np.z, p.trail, 1, 0.4);
        var hit = false;
        var step = prev.distanceTo(np);
        if (step > 0.001) {
          var d = np.clone().sub(prev).normalize();
          var wt = rayColliders(prev.x, prev.y, prev.z, d.x, d.y, d.z, step + 0.1);
          if (wt <= step + 0.1) { var ip = prev.clone().addScaledVector(d, Math.max(0, wt - 0.05)); projImpact(p, ip.x, ip.y, ip.z); hit = true; }
        }
        if (!hit && np.y <= 0.06) { projImpact(p, np.x, 0.15, np.z); hit = true; }
        if (!hit) {
          if (p.mine) {
            for (var b = 0; b < bots.length; b++) {
              var bot = bots[b]; if (!bot.alive) continue;
              var dx = np.x - bot.pos.x, dy = np.y - 1.1, dz = np.z - bot.pos.z;
              if (dx * dx + dy * dy + dz * dz < 0.95) {
                if (p.radius > 0) explodeAt(np.x, np.y, np.z, p.radius, p.dmg, p.el, true, player);
                else { damageEntity(bot, p.dmg, player, false, np.clone()); if (p.onHit) p.onHit(np.clone(), bot); }
                hit = true; break;
              }
            }
          } else if (player.alive) {
            var pdx = np.x - player.pos.x, pdy = np.y - (player.pos.y + 1.1), pdz = np.z - player.pos.z;
            if (pdx * pdx + pdy * pdy + pdz * pdz < 0.8) { damageEntity(player, p.dmg, p.src, false, np.clone()); hit = true; }
          }
        }
        if (hit || p.life <= 0) { scene.remove(p.mesh); p.mesh.material.dispose(); projs.splice(i, 1); }
      }
    }
    function eyeProj(speed, opts) {
      var dir = new THREE.Vector3();
      camera.getWorldDirection(dir);
      opts.pos = eyePos(player).clone().addScaledVector(dir, 0.9);
      opts.vel = dir.multiplyScalar(speed);
      opts.mine = true; opts.src = player;
      spawnProj(opts);
    }
    function botCastPower(bot, target) {
      var el = ELEMENTS[bot.elIdx];
      var o = new THREE.Vector3(bot.pos.x, 1.45, bot.pos.z);
      var tp = new THREE.Vector3(target.pos.x + (Math.random() - 0.5) * 1.6, target.pos.y + 1.1, target.pos.z + (Math.random() - 0.5) * 1.6);
      var vel = tp.sub(o).normalize().multiplyScalar(30);
      spawnProj({ pos: o, vel: vel, dmg: 13, el: bot.elIdx, mine: false, src: bot, color: el.color, trail: el.color });
      tone(600, 200, 0.12, 'sawtooth', 0.07);
    }

    /* ----- zonas persistentes: campos, ciclones, tsunami, furacão ----- */
    var zones = [];
    var zoneGeo = new THREE.CylinderGeometry(1, 1.15, 3.4, 20, 1, true);
    function spawnZone(o) {
      var mesh = o.mesh || new THREE.Mesh(zoneGeo, new THREE.MeshBasicMaterial({ color: o.color, transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
      if (!o.mesh) mesh.scale.set(o.r, o.scaleY || 1, o.r);
      mesh.position.set(o.x, 1.7, o.z);
      scene.add(mesh);
      zones.push({ x: o.x, z: o.z, r: o.r, dur: o.dur, dps: o.dps || 0, pull: o.pull || 0, slowF: o.slowF || 0,
        el: o.el, mesh: mesh, tick: 0, kind: o.kind || 'zone', dirX: o.dirX || 0, dirZ: o.dirZ || 0,
        speed: o.speed || 0, traveled: 0, hitSet: {} });
    }
    function updateZones(dt) {
      for (var i = zones.length - 1; i >= 0; i--) {
        var zn = zones[i];
        zn.dur -= dt; zn.tick -= dt;
        if (zn.kind !== 'wave') zn.mesh.rotation.y += dt * 2.4;
        if (zn.speed > 0) {
          var mv = zn.speed * dt;
          zn.x += zn.dirX * mv; zn.z += zn.dirZ * mv; zn.traveled += mv;
          zn.mesh.position.x = zn.x; zn.mesh.position.z = zn.z;
          if (zn.kind === 'wave') spawnParticles(zn.x, 1, zn.z, 0x38b6ff, 2, 2.2);
          if (zn.kind === 'storm' && Math.random() < dt * 20) spawnParticles(zn.x + (Math.random() - 0.5) * 8, 2.2, zn.z + (Math.random() - 0.5) * 8, 0x7dff9a, 1, 2);
        }
        var tickNow = zn.tick <= 0;
        if (tickNow) zn.tick = 0.25;
        bots.forEach(function (bot, bi) {
          if (!bot.alive) return;
          var relx = bot.pos.x - zn.x, relz = bot.pos.z - zn.z;
          if (zn.kind === 'wave') {
            var along = relx * zn.dirX + relz * zn.dirZ;
            var lat = Math.abs(relx * zn.dirZ - relz * zn.dirX);
            if (Math.abs(along) < 2.4 && lat < 7.6 && !zn.hitSet[bi]) {
              zn.hitSet[bi] = 1;
              damageEntity(bot, 55, player, false, new THREE.Vector3(bot.pos.x, 1.3, bot.pos.z));
              bot.stunT = Math.max(bot.stunT, 0.8);
              knockBot(bot, -relx, -relz, 3);
            }
            return;
          }
          var d = Math.sqrt(relx * relx + relz * relz);
          if (d < zn.r) {
            if (zn.pull > 0 && d > 0.6) { bot.pos.x -= relx / d * zn.pull * dt; bot.pos.z -= relz / d * zn.pull * dt; collideCircle(bot.pos, 0.55); }
            if (zn.slowF > 0) applySlow(bot, zn.slowF, 0.4);
            if (tickNow && zn.dps > 0) damageEntity(bot, zn.dps * 0.25, player, false, null);
            if (Math.random() < dt * 6) spawnParticles(bot.pos.x, 1.4, bot.pos.z, ELEMENTS[zn.el].color, 1, 1.6);
          }
        });
        if (zn.dur <= 0 || zn.traveled > 46) { scene.remove(zn.mesh); if (zn.mesh.material) zn.mesh.material.dispose(); zones.splice(i, 1); }
      }
    }

    /* ----- muralha de pedra (Terra) ----- */
    var wallState = null;
    function clearWall() {
      if (!wallState) return;
      scene.remove(wallState.mesh);
      var ix = colliders.indexOf(wallState.col);
      if (ix >= 0) colliders.splice(ix, 1);
      wallState = null;
    }
    function spawnWall() {
      clearWall();
      var fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
      var cx = player.pos.x + fx * 3.4, cz = player.pos.z + fz * 3.4;
      var alongX = Math.abs(fx) > Math.abs(fz);
      var w = alongX ? 5.2 : 0.9, d = alongX ? 0.9 : 5.2;
      var mesh = new THREE.Mesh(new THREE.BoxGeometry(w, 2.7, d),
        new THREE.MeshStandardMaterial({ color: 0x8a6b42, roughness: 1, transparent: true }));
      mesh.position.set(cx, 1.35, cz); mesh.castShadow = true; mesh.receiveShadow = true;
      scene.add(mesh);
      var col = { x1: cx - w / 2, z1: cz - d / 2, x2: cx + w / 2, z2: cz + d / 2, h: 2.7 };
      colliders.push(col);
      wallState = { mesh: mesh, col: col, t: 9 };
      spawnParticles(cx, 1, cz, 0xc98d4b, 16, 3);
      noiseBurst(0.25, 0.35, 500);
    }

    /* ============================== OS 30 PODERES ============================== */
    // FOGO
    function castFogo1() { eyeProj(36, { dmg: 42, radius: 3.2, el: 0, color: 0xff7a29, trail: 0xff9a3e }); }
    function castFogo2() { shieldUp(60, 6, 16, 0); centerMsg('ESCUDO DE CHAMAS!', 1.1); spawnParticles(player.pos.x, 1.2, player.pos.z, 0xff7a29, 14, 2.4); }
    function castFogo3() {
      var a = aimInfo(65), tx = a.point.x, tz = a.point.z;
      for (var i = 0; i < 6; i++) {
        (function (n) {
          pendingFx.push({ t: n * 0.16, fn: function () {
            spawnProj({ pos: new THREE.Vector3(tx + (Math.random() - 0.5) * 9, 36, tz + (Math.random() - 0.5) * 9),
              vel: new THREE.Vector3((Math.random() - 0.5) * 2, -36, (Math.random() - 0.5) * 2),
              dmg: 42, radius: 3.4, el: 0, mine: true, src: player, color: 0xff7a29, trail: 0xffb020, scale: 1.5 });
          } });
        })(i);
      }
      centerMsg('CHUVA DE METEOROS!', 1.1);
    }
    function castFogo4() {
      explodeAt(player.pos.x, 1.1, player.pos.z, 11, 115, 0, true, player);
      spawnWave(player.pos.x, 0.3, player.pos.z, 0xff7a29, 12, 0.8);
      landDip = Math.max(landDip, 0.15);
    }
    // GELO
    function geloSlowAt(pt, bot) {
      if (bot) { applySlow(bot, 0.45, 3); return; }
      bots.forEach(function (b) { if (!b.alive) return; var dx = b.pos.x - pt.x, dz = b.pos.z - pt.z; if (dx * dx + dz * dz < 5.3) applySlow(b, 0.45, 3); });
    }
    function castGelo1() { eyeProj(46, { dmg: 30, el: 1, color: 0x6ee7ff, trail: 0xaee9ff, onHit: geloSlowAt }); }
    function castGelo2() { shieldUp(75, 6, 0, 0.35); centerMsg('ARMADURA DE GELO!', 1.1); spawnParticles(player.pos.x, 1.2, player.pos.z, 0x6ee7ff, 14, 2.2); }
    function castGelo3() {
      var hit = 0;
      bots.forEach(function (b) { if (!b.alive) return; var dx = b.pos.x - player.pos.x, dz = b.pos.z - player.pos.z; if (dx * dx + dz * dz < 42.25) { b.freezeT = Math.max(b.freezeT, 2.2); damageEntity(b, 25, player, false, null); hit++; } });
      spawnWave(player.pos.x, 0.3, player.pos.z, 0x6ee7ff, 7, 0.6);
      spawnParticles(player.pos.x, 1.2, player.pos.z, 0xaee9ff, 22, 3.4);
      centerMsg(hit ? 'NOVA GLACIAL!' : 'NOVA GLACIAL — NINGUÉM POR PERTO', 1.1);
    }
    function castGelo4() {
      var a = aimInfo(60);
      bots.forEach(function (b) { if (!b.alive) return; var dx = b.pos.x - a.point.x, dz = b.pos.z - a.point.z; if (dx * dx + dz * dz < 100) { b.freezeT = Math.max(b.freezeT, 4); damageEntity(b, 45, player, false, null); } });
      spawnZone({ x: a.point.x, z: a.point.z, r: 10, dur: 1.4, el: 1, color: 0x6ee7ff });
      spawnWave(a.point.x, 0.3, a.point.z, 0x6ee7ff, 10.5, 0.7);
      spawnParticles(a.point.x, 1.5, a.point.z, 0xaee9ff, 30, 4.5);
    }
    // RAIO
    function castRaio1() {
      var a = aimInfo(60);
      spawnBolt(a.point.x, Math.max(0.4, a.point.y), a.point.z, 0xd8ecff);
      flashLight.position.set(a.point.x, a.point.y + 1.5, a.point.z); flashLight.intensity = 3;
      tone(200, 2600, 0.1, 'square', 0.22); noiseBurst(0.12, 0.3, 4200);
      var hitSet = [];
      bots.forEach(function (b) { if (!b.alive) return; var dx = b.pos.x - a.point.x, dz = b.pos.z - a.point.z; if (dx * dx + dz * dz < 10.2) { damageEntity(b, 38, player, false, new THREE.Vector3(b.pos.x, 1.5, b.pos.z)); hitSet.push(b); } });
      var srcPt = hitSet.length ? hitSet[0].pos : a.point;
      var best = null, bd = 42;
      bots.forEach(function (b) { if (!b.alive || hitSet.indexOf(b) >= 0) return; var dx = b.pos.x - srcPt.x, dz = b.pos.z - srcPt.z, d = dx * dx + dz * dz; if (d < bd) { bd = d; best = b; } });
      if (best) { spawnBolt(best.pos.x, 1.6, best.pos.z, 0xd8ecff); damageEntity(best, 22, player, false, null); }
    }
    function castRaio2() {
      var fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
      var stepLen = 0.6, moved = 0, tmp = new THREE.Vector3();
      spawnParticles(player.pos.x, 1.1, player.pos.z, 0xffd83d, 12, 2);
      while (moved < 11) {
        tmp.set(player.pos.x + fx * stepLen, 0, player.pos.z + fz * stepLen);
        collideCircle(tmp, 0.6);
        var ddx = tmp.x - player.pos.x, ddz = tmp.z - player.pos.z;
        if (Math.sqrt(ddx * ddx + ddz * ddz) < stepLen * 0.45) break;
        player.pos.x = tmp.x; player.pos.z = tmp.z; moved += stepLen;
        spawnParticles(player.pos.x, 1.1, player.pos.z, 0xffd83d, 2, 1.2);
      }
      noiseBurst(0.16, 0.3, 3600); tone(300, 1800, 0.14, 'square', 0.18);
      centerMsg('PASSO RELÂMPAGO!', 0.9);
    }
    function castRaio3() { spawnZone({ x: player.pos.x, z: player.pos.z, r: 5, dur: 4, dps: 17, slowF: 0.25, el: 2, color: 0xffd83d }); centerMsg('CAMPO ESTÁTICO!', 1.1); }
    function castRaio4() {
      var struck = [];
      bots.forEach(function (b) {
        if (!b.alive) return;
        var dx = b.pos.x - player.pos.x, dz = b.pos.z - player.pos.z;
        if (dx * dx + dz * dz < 3844 && hasLOS(player.pos.x, player.pos.z, b.pos.x, b.pos.z)) {
          spawnBolt(b.pos.x, 1.7, b.pos.z, 0xd8ecff);
          damageEntity(b, 60, player, false, new THREE.Vector3(b.pos.x, 1.6, b.pos.z));
          struck.push(b);
        }
      });
      struck.slice().forEach(function (s) {
        var best = null, bd = 49;
        bots.forEach(function (b) { if (!b.alive || struck.indexOf(b) >= 0) return; var dx = b.pos.x - s.pos.x, dz = b.pos.z - s.pos.z, d = dx * dx + dz * dz; if (d < bd) { bd = d; best = b; } });
        if (best) { struck.push(best); spawnBolt(best.pos.x, 1.7, best.pos.z, 0xd8ecff); damageEntity(best, 25, player, false, null); }
      });
      if (!struck.length) { var a = aimInfo(60); spawnBolt(a.point.x, Math.max(0.4, a.point.y), a.point.z, 0xd8ecff); explodeAt(a.point.x, Math.max(0.5, a.point.y), a.point.z, 3.5, 40, 2, true, player); }
      flashLight.intensity = 4;
    }
    // ÁGUA
    function castAgua1() { eyeProj(40, { dmg: 30, el: 3, color: 0x38b6ff, trail: 0x8fd8ff, onHit: function (pt, bot) { if (bot) { knockBot(bot, pt.x - player.pos.x, pt.z - player.pos.z, 2.8); applySlow(bot, 0.2, 1.5); } } }); }
    function castAgua2() {
      player.healT = 3;
      player.shieldHp = Math.max(player.shieldHp, 25);
      player.shieldT = Math.max(player.shieldT, 4);
      shieldMesh.material.color.set(0x38b6ff);
      centerMsg('MARÉ CURATIVA!', 1.1);
      spawnParticles(player.pos.x, 1.1, player.pos.z, 0x2ee6c8, 16, 2.2);
    }
    function castAgua3() {
      var a = aimInfo(55);
      spawnZone({ x: a.point.x, z: a.point.z, r: 3.2, dur: 0.9, el: 3, color: 0x38b6ff });
      bots.forEach(function (b) { if (!b.alive) return; var dx = b.pos.x - a.point.x, dz = b.pos.z - a.point.z; if (dx * dx + dz * dz < 11.6) { damageEntity(b, 45, player, false, new THREE.Vector3(b.pos.x, 1.4, b.pos.z)); b.stunT = Math.max(b.stunT, 1.6); } });
      spawnParticles(a.point.x, 1.6, a.point.z, 0x8fd8ff, 24, 4);
      noiseBurst(0.25, 0.3, 1500);
    }
    function castAgua4() {
      var fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
      var wm = new THREE.Mesh(new THREE.BoxGeometry(15, 3.4, 1.6),
        new THREE.MeshBasicMaterial({ color: 0x2f9fe8, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }));
      wm.rotation.y = Math.atan2(fx, fz);
      spawnZone({ kind: 'wave', x: player.pos.x + fx * 3, z: player.pos.z + fz * 3, r: 6, dur: 3, el: 3, color: 0x38b6ff, dirX: fx, dirZ: fz, speed: 26, mesh: wm });
      centerMsg('TSUNAMI!', 1.2);
    }
    // TERRA
    function castTerra1() { eyeProj(30, { dmg: 48, radius: 3, el: 4, color: 0xc98d4b, trail: 0xa8763e, grav: 7, scale: 1.7 }); }
    function castTerra2() { spawnWall(); centerMsg('MURALHA DE PEDRA!', 1.1); }
    function castTerra3() {
      bots.forEach(function (b) { if (!b.alive) return; var dx = b.pos.x - player.pos.x, dz = b.pos.z - player.pos.z; if (dx * dx + dz * dz < 72.25) { damageEntity(b, 35, player, false, null); b.stunT = Math.max(b.stunT, 1.2); } });
      spawnWave(player.pos.x, 0.3, player.pos.z, 0xc98d4b, 9, 0.6);
      spawnParticles(player.pos.x, 0.5, player.pos.z, 0xc98d4b, 20, 3.6);
      landDip = Math.max(landDip, 0.15); noiseBurst(0.3, 0.4, 420);
      centerMsg('TERREMOTO!', 1.1);
    }
    function castTerra4() {
      var a = aimInfo(70);
      var back = new THREE.Vector3(player.pos.x - a.point.x, 0, player.pos.z - a.point.z).normalize();
      var sp = new THREE.Vector3(a.point.x + back.x * 9, 34, a.point.z + back.z * 9);
      var vel = new THREE.Vector3(a.point.x - sp.x, 0.6 - sp.y, a.point.z - sp.z).normalize().multiplyScalar(50);
      spawnProj({ pos: sp, vel: vel, dmg: 125, radius: 9, el: 4, mine: true, src: player, color: 0xa8763e, trail: 0xc98d4b, scale: 3.4 });
    }
    // VENTO
    function castVento1() { eyeProj(54, { dmg: 24, el: 5, color: 0x7dff9a, trail: 0xbfffd0, onHit: function (pt, bot) { if (bot) knockBot(bot, pt.x - player.pos.x, pt.z - player.pos.z, 1.4); } }); }
    function castVento2() {
      if (sliding) { sliding = false; slideCoolT = 0.25; }
      player.vy = 11.6; player.grounded = false;
      var fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
      player.velX += fx * 5.5; player.velZ += fz * 5.5;
      player.glideT = 1.5; lastWallJumpId = -2; jumpBufferT = 0;
      spawnParticles(player.pos.x, 0.5, player.pos.z, 0x7dff9a, 14, 2.6);
      noiseBurst(0.2, 0.25, 2800);
      centerMsg('IMPULSO AÉREO!', 1);
    }
    function castVento3() { var a = aimInfo(55); spawnZone({ x: a.point.x, z: a.point.z, r: 5.5, dur: 4, dps: 12, pull: 5.5, el: 5, color: 0x7dff9a }); centerMsg('CICLONE!', 1.1); }
    function castVento4() {
      var fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
      spawnZone({ kind: 'storm', x: player.pos.x + fx * 4, z: player.pos.z + fz * 4, r: 6, dur: 3.4, dps: 30, pull: 6.5, el: 5, color: 0x7dff9a, dirX: fx, dirZ: fz, speed: 13, scaleY: 2.4 });
    }

    /* ----- PODER 4 (tecla B): inspirados na tabela de superpoderes — Lava, Neve, Plasma, Névoa, Cristal e Som ----- */
    function castFogo5() { // Lava
      var a = aimInfo(55);
      spawnZone({ x: a.point.x, z: a.point.z, r: 5, dur: 5, dps: 30, el: 0, color: 0xff5a1f });
      bots.forEach(function (b) { if (!b.alive) return; var dx = b.pos.x - a.point.x, dz = b.pos.z - a.point.z; if (dx * dx + dz * dz < 25) applyBurn(b, 8, 3, player); });
      spawnWave(a.point.x, 0.3, a.point.z, 0xff5a1f, 5.5, 0.6);
      spawnParticles(a.point.x, 0.8, a.point.z, 0xff7a29, 22, 3.4);
      centerMsg('RIO DE LAVA!', 1.1);
    }
    function castGelo5() { // Neve
      var a = aimInfo(55);
      spawnZone({ x: a.point.x, z: a.point.z, r: 7, dur: 5, dps: 8, slowF: 0.5, el: 1, color: 0xbfeaff });
      spawnWave(a.point.x, 0.3, a.point.z, 0xbfeaff, 7.5, 0.6);
      spawnParticles(a.point.x, 1.6, a.point.z, 0xffffff, 26, 3.8);
      centerMsg('NEVASCA!', 1.1);
    }
    function castRaio5() { // Plasma
      eyeProj(30, { dmg: 70, radius: 4.4, el: 2, color: 0xd06bff, trail: 0xe2a6ff, scale: 2.3 });
      centerMsg('ESFERA DE PLASMA!', 1);
    }
    function castAgua5() { // Névoa
      player.hp = Math.min(player.maxHp, player.hp + 30);
      shieldUp(35, 6, 0, 0);
      bots.forEach(function (b) { if (b.target === player) b.target = null; });
      spawnParticles(player.pos.x, 1.1, player.pos.z, 0xcfeaff, 24, 2.2);
      spawnWave(player.pos.x, 0.3, player.pos.z, 0x9fd8ff, 6, 0.6);
      centerMsg('NÉVOA RESTAURADORA! +30 DE VIDA', 1.1);
      updateHUD();
    }
    function castTerra5() { // Cristal
      var a = aimInfo(60);
      explodeAt(a.point.x, Math.max(0.6, a.point.y), a.point.z, 5.5, 70, 4, true, player);
      bots.forEach(function (b) { if (!b.alive) return; var dx = b.pos.x - a.point.x, dz = b.pos.z - a.point.z; if (dx * dx + dz * dz < 36) applySlow(b, 0.4, 2.5); });
      spawnParticles(a.point.x, 1.2, a.point.z, 0xd8f4ff, 18, 3.6);
      centerMsg('ERUPÇÃO DE CRISTAL!', 1.1);
    }
    function castVento5() { // Som
      var fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw), hit = 0;
      bots.forEach(function (b) {
        if (!b.alive) return;
        var dx = b.pos.x - player.pos.x, dz = b.pos.z - player.pos.z;
        var d = Math.sqrt(dx * dx + dz * dz);
        if (d < 13 && d > 0.1 && (dx * fx + dz * fz) / d > 0.45) {
          damageEntity(b, 35, player, false, new THREE.Vector3(b.pos.x, 1.3, b.pos.z));
          knockBot(b, dx, dz, 5.5);
          b.stunT = Math.max(b.stunT, 0.8);
          hit++;
        }
      });
      spawnWave(player.pos.x + fx * 2, 0.4, player.pos.z + fz * 2, 0x7dff9a, 9, 0.5);
      noiseBurst(0.28, 0.45, 3000); tone(180, 900, 0.22, 'sawtooth', 0.2);
      centerMsg(hit ? 'ONDA SÔNICA!' : 'ONDA SÔNICA — NINGUÉM NA FRENTE', 1.1);
    }

    var POWER_CAST = [
      [castFogo1, castFogo2, castFogo3, castFogo5, castFogo4],
      [castGelo1, castGelo2, castGelo3, castGelo5, castGelo4],
      [castRaio1, castRaio2, castRaio3, castRaio5, castRaio4],
      [castAgua1, castAgua2, castAgua3, castAgua5, castAgua4],
      [castTerra1, castTerra2, castTerra3, castTerra5, castTerra4],
      [castVento1, castVento2, castVento3, castVento5, castVento4]
    ];

    /* ============================== PODERES DA LOJA (2 por elemento) ============================== */
    // slot 1 = substitui o poder da tecla G · slot 4 = substitui o SUPREMO (tecla X)
    var SHOP_POWERS = [
      [ { slot: 1, name: 'Explosão Ígnea', price: 700, desc: 'Explosão de fogo ao seu redor: 55 de dano e incendeia quem estiver perto.' },
        { slot: 4, name: 'Fênix Devastadora', price: 1500, desc: 'Explosão colossal na mira (140 de dano) e ainda levanta um escudo de chamas em você.' } ],
      [ { slot: 1, name: 'Prisão Glacial', price: 700, desc: 'Congela por 3s todos os inimigos perto do ponto da mira, com 25 de dano.' },
        { slot: 4, name: 'Zero Absoluto', price: 1500, desc: 'Congela TODOS os inimigos do mapa por 3,2s, com 35 de dano em cada um.' } ],
      [ { slot: 1, name: 'Cadeia Voltaica', price: 700, desc: 'Raios saltam para os 4 inimigos visíveis mais próximos: 32 de dano em cada.' },
        { slot: 4, name: 'Fúria do Céu', price: 1500, desc: 'Raios atingem TODOS os inimigos (55 de dano), mesmo atrás de cobertura, e um campo estático protege você.' } ],
      [ { slot: 1, name: 'Fonte Vital', price: 700, desc: 'Recupera 65 de vida na hora e ainda ganha um escudo de 30.' },
        { slot: 4, name: 'Dilúvio', price: 1500, desc: 'Quatro tsunamis partem de você para todos os lados ao mesmo tempo.' } ],
      [ { slot: 1, name: 'Erupção de Espinhos', price: 700, desc: 'Três explosões de pedra avançam em linha na direção da mira.' },
        { slot: 4, name: 'Avatar Titã', price: 1500, desc: 'Escudo de 120 por 8s e um terremoto que causa 50 de dano e atordoa ao redor.' } ],
      [ { slot: 1, name: 'Asas da Tempestade', price: 700, desc: 'Superimpulso aéreo com planeio longo — e libera de novo o pulo na parede.' },
        { slot: 4, name: 'Olho do Furacão', price: 1500, desc: 'Ciclone gigante na mira que puxa e fere tudo ao redor por 5s.' } ]
    ];
    function shopDefFor(elIdx, slot) {
      var arr = SHOP_POWERS[elIdx] || [];
      for (var i = 0; i < arr.length; i++) if (arr[i].slot === slot) return arr[i];
      return null;
    }
    function isShopEquipped(elIdx, slot) { return !!equippedShop[elIdx + '-' + slot]; }
    function effPower(elIdx, slot) {
      if (isShopEquipped(elIdx, slot)) { var d = shopDefFor(elIdx, slot); if (d) return d; }
      return ELEMENTS[elIdx].powers[slot];
    }
    // FOGO (loja)
    function castShopFogoA() { explodeAt(player.pos.x, 1.1, player.pos.z, 6.5, 55, 0, true, player); spawnWave(player.pos.x, 0.3, player.pos.z, 0xff7a29, 7, 0.6); centerMsg('EXPLOSÃO ÍGNEA!', 1.1); }
    function castShopFogoB() {
      var a = aimInfo(60);
      explodeAt(a.point.x, Math.max(0.6, a.point.y), a.point.z, 9.5, 140, 0, true, player);
      spawnWave(a.point.x, 0.3, a.point.z, 0xff7a29, 10, 0.7);
      shieldUp(45, 5, 10, 0);
    }
    // GELO (loja)
    function castShopGeloA() {
      var a = aimInfo(55), hit = 0;
      bots.forEach(function (b) { if (!b.alive) return; var dx = b.pos.x - a.point.x, dz = b.pos.z - a.point.z; if (dx * dx + dz * dz < 36) { b.freezeT = Math.max(b.freezeT, 3); damageEntity(b, 25, player, false, null); hit++; } });
      spawnZone({ x: a.point.x, z: a.point.z, r: 6, dur: 1.2, el: 1, color: 0x6ee7ff });
      spawnWave(a.point.x, 0.3, a.point.z, 0x6ee7ff, 6.5, 0.6);
      spawnParticles(a.point.x, 1.4, a.point.z, 0xaee9ff, 22, 3.6);
      centerMsg(hit ? 'PRISÃO GLACIAL!' : 'PRISÃO GLACIAL — NINGUÉM NA ÁREA', 1.1);
    }
    function castShopGeloB() {
      var hit = 0;
      bots.forEach(function (b) { if (!b.alive) return; b.freezeT = Math.max(b.freezeT, 3.2); damageEntity(b, 35, player, false, null); spawnParticles(b.pos.x, 1.4, b.pos.z, 0xaee9ff, 6, 2.4); hit++; });
      spawnWave(player.pos.x, 0.3, player.pos.z, 0x6ee7ff, 13, 0.8);
      centerMsg(hit ? 'ZERO ABSOLUTO!' : 'ZERO ABSOLUTO — SEM ALVOS', 1.2);
    }
    // RAIO (loja)
    function castShopRaioA() {
      var cand = [];
      bots.forEach(function (b) {
        if (!b.alive) return;
        var dx = b.pos.x - player.pos.x, dz = b.pos.z - player.pos.z, d = dx * dx + dz * dz;
        if (d < 900 && hasLOS(player.pos.x, player.pos.z, b.pos.x, b.pos.z)) cand.push({ b: b, d: d });
      });
      cand.sort(function (x, y) { return x.d - y.d; });
      cand = cand.slice(0, 4);
      if (!cand.length) { centerMsg('CADEIA VOLTAICA — NENHUM ALVO VISÍVEL', 1.1); return; }
      cand.forEach(function (o, i) {
        pendingFx.push({ t: i * 0.09, fn: function () { spawnBolt(o.b.pos.x, 1.6, o.b.pos.z, 0xffe97a); damageEntity(o.b, 32, player, false, null); } });
      });
      centerMsg('CADEIA VOLTAICA!', 1.1);
    }
    function castShopRaioB() {
      var hit = 0;
      bots.forEach(function (b) { if (!b.alive) return; spawnBolt(b.pos.x, 1.7, b.pos.z, 0xd8ecff); damageEntity(b, 55, player, false, new THREE.Vector3(b.pos.x, 1.6, b.pos.z)); hit++; });
      spawnZone({ x: player.pos.x, z: player.pos.z, r: 6, dur: 4, dps: 20, slowF: 0.2, el: 2, color: 0xffd83d });
      flashLight.intensity = 4;
      centerMsg(hit ? 'FÚRIA DO CÉU!' : 'FÚRIA DO CÉU — SEM ALVOS', 1.2);
    }
    // ÁGUA (loja)
    function castShopAguaA() {
      player.hp = Math.min(player.maxHp, player.hp + 65);
      shieldUp(30, 5, 0, 0);
      spawnParticles(player.pos.x, 1.1, player.pos.z, 0x2ee6c8, 20, 2.6);
      centerMsg('FONTE VITAL! +65 DE VIDA', 1.1);
      updateHUD();
    }
    function tsunamiWave(fx, fz) {
      var wm = new THREE.Mesh(new THREE.BoxGeometry(15, 3.4, 1.6),
        new THREE.MeshBasicMaterial({ color: 0x2f9fe8, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }));
      wm.rotation.y = Math.atan2(fx, fz);
      spawnZone({ kind: 'wave', x: player.pos.x + fx * 3, z: player.pos.z + fz * 3, r: 6, dur: 3, el: 3, color: 0x38b6ff, dirX: fx, dirZ: fz, speed: 26, mesh: wm });
    }
    function castShopAguaB() {
      for (var k = 0; k < 4; k++) {
        var a = player.yaw + k * Math.PI / 2;
        tsunamiWave(-Math.sin(a), -Math.cos(a));
      }
      noiseBurst(0.35, 0.4, 1100);
      centerMsg('DILÚVIO!', 1.3);
    }
    // TERRA (loja)
    function castShopTerraA() {
      var fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
      for (var i = 0; i < 3; i++) {
        (function (n) {
          var d = 6 + n * 5;
          var x = player.pos.x + fx * d, z = player.pos.z + fz * d;
          pendingFx.push({ t: n * 0.13, fn: function () { explodeAt(x, 0.8, z, 3.6, 46, 4, true, player); } });
        })(i);
      }
      centerMsg('ERUPÇÃO DE ESPINHOS!', 1.1);
    }
    function castShopTerraB() {
      shieldUp(120, 8, 0, 0);
      bots.forEach(function (b) { if (!b.alive) return; var dx = b.pos.x - player.pos.x, dz = b.pos.z - player.pos.z; if (dx * dx + dz * dz < 81) { damageEntity(b, 50, player, false, null); b.stunT = Math.max(b.stunT, 1.4); } });
      spawnWave(player.pos.x, 0.3, player.pos.z, 0xc98d4b, 9.5, 0.7);
      spawnParticles(player.pos.x, 0.6, player.pos.z, 0xc98d4b, 24, 3.8);
      landDip = Math.max(landDip, 0.14);
      centerMsg('AVATAR TITÃ!', 1.2);
    }
    // VENTO (loja)
    function castShopVentoA() {
      if (sliding) { sliding = false; slideCoolT = 0.25; }
      player.vy = 13; player.grounded = false;
      var fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
      player.velX += fx * 9; player.velZ += fz * 9;
      player.glideT = 3; lastWallJumpId = -2; jumpBufferT = 0;
      spawnParticles(player.pos.x, 0.5, player.pos.z, 0x7dff9a, 18, 3);
      noiseBurst(0.22, 0.3, 2800);
      centerMsg('ASAS DA TEMPESTADE!', 1.1);
    }
    function castShopVentoB() {
      var a = aimInfo(55);
      spawnZone({ x: a.point.x, z: a.point.z, r: 9, dur: 5, dps: 34, pull: 8, el: 5, color: 0x7dff9a, scaleY: 2.2 });
      spawnWave(a.point.x, 0.3, a.point.z, 0x7dff9a, 9.5, 0.7);
      centerMsg('OLHO DO FURACÃO!', 1.2);
    }
    var SHOP_CAST = [
      [null, castShopFogoA, null, null, castShopFogoB],
      [null, castShopGeloA, null, null, castShopGeloB],
      [null, castShopRaioA, null, null, castShopRaioB],
      [null, castShopAguaA, null, null, castShopAguaB],
      [null, castShopTerraA, null, null, castShopTerraB],
      [null, castShopVentoA, null, null, castShopVentoB]
    ];
    function castPower(slot) {
      if (state !== 'playing' || !player.alive) return;
      var meta = POWER_META[slot];
      if (pwrState.cds[slot] > 0) return;
      if (pwrState.energy < meta.cost) { tone(170, 110, 0.09, 'square', 0.16); centerMsg('SEM ENERGIA — ACERTE INIMIGOS PARA ENCHER', 1); return; }
      pwrState.energy -= meta.cost;
      pwrState.cds[slot] = meta.cd;
      sfxCast(selElement, slot === 4);
      var shopFn = SHOP_CAST[selElement][slot];
      if (shopFn && isShopEquipped(selElement, slot)) shopFn();
      else POWER_CAST[selElement][slot]();
      if (slot === 4) centerMsg('SUPREMO — ' + effPower(selElement, 4).name.toUpperCase() + '!', 1.8);
      updatePowerHUD();
    }
    function resetPowers() {
      pwrState.energy = 60; pwrState.cds = [0, 0, 0, 0, 0];
      player.shieldHp = player.maxShield; player.shieldT = 0; player.healT = 0; player.glideT = 0; player.auraDps = 0; player.auraSlow = 0;
      projs.forEach(function (p) { scene.remove(p.mesh); }); projs = [];
      zones.forEach(function (z) { scene.remove(z.mesh); }); zones = [];
      waves.forEach(function (w) { scene.remove(w.mesh); }); waves = [];
      bolts.forEach(function (b) { scene.remove(b.line); }); bolts = [];
      pendingFx = [];
      clearWall();
      updatePowerHUD();
    }

    /* ----- menu de elementos + barra de poderes do HUD ----- */
    function buildElementMenu() {
      var grid = $('elGrid'); if (!grid) return;
      grid.innerHTML = '';
      ELEMENTS.forEach(function (el, i) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'elcard' + (i === selElement ? ' sel' : '');
        b.style.setProperty('--ec', el.css);
        b.setAttribute('aria-label', 'Escolher elemento ' + el.name);
        var powersHtml = el.powers.map(function (p, j) {
          return '<li><span class="pk2">' + POWER_META[j].key + ' · ' + POWER_META[j].cost + '</span> <b></b> — ' + p.desc + '</li>';
        }).join('');
        b.innerHTML = '<span class="elhead">' + el.icon + '<span><span class="elname">' + el.name + '</span><span class="eltag">' + el.tag + '</span></span></span><ul>' + powersHtml + '</ul>';
        var lis = b.querySelectorAll('li b');
        el.powers.forEach(function (p, j) { if (lis[j]) lis[j].textContent = p.name; });
        b.addEventListener('click', function () { audioInit(); selectElement(i); tone(660, 990, 0.1, 'sine', 0.2); });
        grid.appendChild(b);
      });
    }
    function buildPowerSlots() {
      var wrap = $('powerSlots'); if (!wrap) return;
      wrap.innerHTML = '';
      var el = ELEMENTS[selElement];
      el.powers.forEach(function (baseP, j) {
        var p = effPower(selElement, j); // poder da loja equipado entra no lugar do original
        var b = document.createElement('button');
        b.type = 'button'; b.className = 'pslot' + (isShopEquipped(selElement, j) ? ' shopPower' : ''); b.id = 'pslot' + j;
        b.setAttribute('aria-label', 'Poder ' + (j + 1) + ': ' + p.name + ' (tecla ' + POWER_META[j].key + ')');
        b.innerHTML = el.icon + '<span class="pkey">' + POWER_META[j].key + '</span><span class="pname"></span><span class="pcost">' + POWER_META[j].cost + ' energia</span><i class="pcd"></i>';
        b.querySelector('.pname').textContent = p.name;
        b.addEventListener('click', function () { audioInit(); castPower(j); });
        wrap.appendChild(b);
      });
    }
    function updatePowerHUD() {
      var f = $('energyFill'); if (!f) return;
      f.style.width = pwrState.energy + '%';
      var et = $('energyTxt');
      if (et) et.textContent = 'ENERGIA ' + ELEMENTS[selElement].name.toUpperCase() + ' · ' + Math.floor(pwrState.energy);
      for (var j = 0; j < 5; j++) {
        var s = $('pslot' + j); if (!s) continue;
        var cd = pwrState.cds[j];
        s.querySelector('.pcd').style.height = cd > 0 ? Math.min(100, cd / POWER_META[j].cd * 100) + '%' : '0%';
        s.classList.toggle('noEnergy', pwrState.energy < POWER_META[j].cost);
        s.classList.toggle('ultReady', j === 4 && pwrState.energy >= 100 && cd <= 0);
      }
    }
    function selectElement(i) {
      selElement = i;
      var el = ELEMENTS[i];
      document.documentElement.style.setProperty('--elc', el.css);
      shieldMesh.material.color.set(el.color);
      buildElementMenu();
      buildPowerSlots();
      var hn = $('homeElName');
      if (hn) { hn.textContent = el.name; hn.style.color = el.css; }
      updatePowerHUD();
    }
    selectElement(0);

    /* ============================== LOJA: VITRINE ============================== */
    function afterShopChange() {
      renderShop();
      buildPowerSlots();
      updatePowerHUD();
      syncCreditsUI();
    }
    function buyWeapon(idx) {
      if (ownedWeapons[idx] || credits < WEAPONS[idx].price) return;
      credits -= WEAPONS[idx].price;
      ownedWeapons[idx] = true;
      tone(660, 990, 0.12, 'sine', 0.25); tone(990, 1320, 0.14, 'sine', 0.2, 0.09);
      afterShopChange();
      renderWeaponBar();
    }
    function buyShopPower(ei, def) {
      var key = ei + '-' + def.slot;
      if (ownedShop[key] || credits < def.price) return;
      credits -= def.price;
      ownedShop[key] = true;
      equippedShop[key] = true; // comprar já equipa
      tone(660, 990, 0.12, 'sine', 0.25); tone(990, 1320, 0.14, 'sine', 0.2, 0.09);
      afterShopChange();
    }
    function renderShop() {
      syncCreditsUI();
      var wrap = $('shopWeapons'); if (!wrap) return;
      wrap.innerHTML = '';
      [4, 5, 6].forEach(function (idx) {
        var w = WEAPONS[idx];
        var owned = !!ownedWeapons[idx];
        var card = document.createElement('div'); card.className = 'wcard';
        card.innerHTML = '<h4><span>TECLA ' + w.key + ' · LOJA</span><br></h4><p></p>' +
          '<div class="wstats"><span>Dano <b>' + w.dmg + '</b></span><span>Pente <b>' + w.mag + '</b></span><span>Reserva <b>' + w.reserve + '</b></span></div>' +
          '<div class="statBar"><i style="width:' + Math.min(100, Math.round(w.dmg * 1.6)) + '%"></i></div>';
        card.querySelector('h4').appendChild(document.createTextNode(w.name));
        card.querySelector('p').textContent = w.shopDesc;
        var btn = document.createElement('button'); btn.type = 'button'; btn.className = 'buyBtn';
        if (owned) { btn.textContent = '✓ NO SEU ARSENAL'; btn.disabled = true; btn.classList.add('equipped'); }
        else if (credits >= w.price) {
          btn.innerHTML = 'COMPRAR · <span class="priceTag">' + w.price + ' créditos</span>';
          btn.addEventListener('click', function () { audioInit(); buyWeapon(idx); });
        } else { btn.textContent = 'FALTAM ' + (w.price - credits) + ' CRÉDITOS'; btn.disabled = true; }
        card.appendChild(btn);
        wrap.appendChild(card);
      });
      var gw = $('shopGear');
      if (gw) {
        gw.innerHTML = '';
        GEAR.forEach(function (it) {
          var ownedG = !!ownedGear[it.id];
          var card = document.createElement('div'); card.className = 'wcard';
          card.innerHTML = '<h4><span>EQUIPAMENTO · PERMANENTE</span><br></h4><p></p>';
          card.querySelector('h4').appendChild(document.createTextNode(it.name));
          card.querySelector('p').textContent = it.desc;
          var btn = document.createElement('button'); btn.type = 'button'; btn.className = 'buyBtn';
          if (ownedG) { btn.textContent = '✓ INSTALADO'; btn.disabled = true; btn.classList.add('equipped'); }
          else if (credits >= it.price) {
            btn.innerHTML = 'COMPRAR · <span class="priceTag">' + it.price + ' créditos</span>';
            btn.addEventListener('click', function () { audioInit(); buyGear(it.id); });
          } else { btn.textContent = 'FALTAM ' + (it.price - credits) + ' CRÉDITOS'; btn.disabled = true; }
          card.appendChild(btn);
          gw.appendChild(card);
        });
      }
      var pw = $('shopPowers'); if (!pw) return;
      pw.innerHTML = '';
      ELEMENTS.forEach(function (el, ei) {
        var head = document.createElement('div');
        head.className = 'elShopHead'; head.style.setProperty('--ec', el.css);
        head.innerHTML = el.icon + '<span></span>';
        head.querySelector('span').textContent = 'Poderes de ' + el.name;
        pw.appendChild(head);
        var grid = document.createElement('div'); grid.className = 'weaponCards'; grid.style.marginTop = '0';
        SHOP_POWERS[ei].forEach(function (def) {
          var key = ei + '-' + def.slot;
          var owned = !!ownedShop[key], eq = !!equippedShop[key];
          var card = document.createElement('div'); card.className = 'wcard';
          card.innerHTML = '<h4><span>' + (def.slot === 4 ? 'SUPREMO · TECLA X' : 'TECLA G') + '</span><br></h4><p></p>';
          card.querySelector('h4').appendChild(document.createTextNode(def.name));
          card.querySelector('p').textContent = def.desc + (def.slot === 4
            ? ' Substitui o supremo de ' + el.name + ' enquanto equipado.'
            : ' Substitui o poder da tecla G de ' + el.name + ' enquanto equipado.');
          var btn = document.createElement('button'); btn.type = 'button'; btn.className = 'buyBtn';
          if (!owned) {
            if (credits >= def.price) {
              btn.innerHTML = 'COMPRAR · <span class="priceTag">' + def.price + ' créditos</span>';
              btn.addEventListener('click', function () { audioInit(); buyShopPower(ei, def); });
            } else { btn.textContent = 'FALTAM ' + (def.price - credits) + ' CRÉDITOS'; btn.disabled = true; }
          } else if (!eq) {
            btn.textContent = 'EQUIPAR'; btn.classList.add('equip');
            btn.addEventListener('click', function () { audioInit(); equippedShop[key] = true; tone(660, 990, 0.1, 'sine', 0.2); afterShopChange(); });
          } else {
            btn.textContent = '✓ EQUIPADO — TOCAR P/ REMOVER'; btn.classList.add('equipped');
            btn.addEventListener('click', function () { audioInit(); equippedShop[key] = false; afterShopChange(); });
          }
          card.appendChild(btn);
          grid.appendChild(card);
        });
        pw.appendChild(grid);
      });
      renderSkins();
      var sum = $('shopSummary');
      if (sum) {
        var nw = [4, 5, 6].filter(function (i) { return ownedWeapons[i]; }).length;
        var np = Object.keys(ownedShop).length;
        var ns = Object.keys(ownedSkins).length;
        var ng = Object.keys(ownedGear).length;
        sum.textContent = 'Sua coleção: ' + nw + '/3 armas · ' + np + '/12 poderes · ' + ng + '/4 equipamentos · ' + ns + '/' + SKINS.length + ' skins.';
      }
    }
    renderShop();

    /* ============================== MATCH FLOW ============================== */
    function resetMatch() {
      entities.forEach(function (e) { e.kills = 0; e.deaths = 0; e.hp = e.maxHp; e.alive = true; });
      matchTime = MATCH_TIME; matchClock = 0;
      feedEl.innerHTML = '';
      var sp = mapSpawnPoint();
      player.pos.set(sp.x, 0, sp.z); setLook(0, 0);
      player.velX = 0; player.velZ = 0; player.eyeH = EYE;
      sliding = false; slideT = 0; slideCoolT = 0; landDip = 0; touchCrouch = false;
      dashT = 0; dashCoolT = 0; dashingNow = false; jumpHeld = false;
      player.weapons = WEAPONS.map(function (w) { return { ammo: w.mag, reserve: w.reserve }; });
      curWeapon = 1; buildGunModel(curWeapon); switchT = 0;
      syncAmmoMirror(); player.reloading = false; player.vy = 0;
      toggleBigMap(false); renderWeaponBar(); resetPowers();
      bots.forEach(function (b) { respawnBot(b); b.kills = 0; b.deaths = 0; });
      pickups.forEach(function (pk) { pk.active = true; pk.timer = 0; pk.grp.visible = true; });
      $('deathScreen').classList.add('hidden');
      updateHUD();
    }
    function startMatch() {
      audioInit();
      resetMatch();
      state = 'playing';
      $('startScreen').classList.add('hidden');
      $('endScreen').classList.add('hidden');
      $('pauseScreen').classList.add('hidden');
      hudEl.classList.add('on');
      $('touchUI').classList.add('on');
      $('btnPause').classList.add('on');
      if (!isTouch) tryLock();
      centerMsg('FAÇA 20 ABATES PARA VENCER!', 2.2);
    }
    function pauseGame() {
      if (state !== 'playing') return;
      state = 'paused';
      $('pauseScreen').classList.remove('hidden');
      firing = false; aiming = false; keys = {};
      player.velX = 0; player.velZ = 0; sliding = false; touchCrouch = false;
    }
    function resumeGame() {
      if (state !== 'paused') return;
      state = 'playing';
      $('pauseScreen').classList.add('hidden');
      if (!isTouch) tryLock();
    }
    function endMatch(winner) {
      state = 'ended';
      firing = false; aiming = false;
      var soEnd = $('scopeOverlay'); if (soEnd) soEnd.classList.remove('on');
      gunGrp.visible = true;
      if (winner.isPlayer) { credits += 400; syncCreditsUI(); }
      toggleBigMap(false);
      if (document.pointerLockElement) document.exitPointerLock();
      $('endTitle').textContent = winner.isPlayer ? 'VITÓRIA!' : 'FIM DE PARTIDA';
      $('endSub').textContent = winner.isPlayer
        ? 'Você venceu o mata-mata no mapa ' + MAP_INFO[currentMap].name + ' com ' + winner.kills + ' abates. Bônus de vitória: +400 créditos — passe na LOJA!'
        : winner.name + ' venceu no mapa ' + MAP_INFO[currentMap].name + ' com ' + winner.kills + ' abates. Você fez ' + player.kills + ' e juntou ' + credits + ' créditos para gastar na LOJA.';
      renderBoard($('endBody'));
      $('endScreen').classList.remove('hidden');
      hudEl.classList.remove('on');
      $('touchUI').classList.remove('on');
      $('btnPause').classList.remove('on');
      $('board').classList.remove('on');
    }
    $('btnStart').addEventListener('click', startMatch);
    ['btnStart2', 'btnStart3', 'btnStart4', 'btnStart5', 'btnStart6'].forEach(function (id) { var b = $(id); if (b) b.addEventListener('click', startMatch); });
    $('btnAgain').addEventListener('click', startMatch);
    var btnEndShop = $('btnEndShop');
    if (btnEndShop) btnEndShop.addEventListener('click', function () {
      state = 'menu';
      $('endScreen').classList.add('hidden');
      $('startScreen').classList.remove('hidden');
      document.querySelectorAll('.tabBtn').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-tab') === 'paneShop'); });
      document.querySelectorAll('.pane').forEach(function (p) { p.classList.toggle('active', p.id === 'paneShop'); });
      renderShop();
      drawMenuMap();
    });
    $('btnResume').addEventListener('click', resumeGame);
    $('btnRestart').addEventListener('click', startMatch);
    $('btnToMenu').addEventListener('click', function () {
      state = 'menu';
      if (document.pointerLockElement) document.exitPointerLock();
      $('pauseScreen').classList.add('hidden');
      hudEl.classList.remove('on'); $('touchUI').classList.remove('on'); $('btnPause').classList.remove('on');
      toggleBigMap(false);
      $('startScreen').classList.remove('hidden');
      drawMenuMap();
    });
    // Abas do menu principal
    document.querySelectorAll('.tabBtn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        document.querySelectorAll('.tabBtn').forEach(function (b) { b.classList.remove('active'); });
        document.querySelectorAll('.pane').forEach(function (p) { p.classList.remove('active'); });
        btn.classList.add('active');
        $(btn.getAttribute('data-tab')).classList.add('active');
        if (btn.getAttribute('data-tab') === 'paneMap') drawMenuMap();
        if (btn.getAttribute('data-tab') === 'paneShop') renderShop();
      });
    });

    /* ============================== MAIN LOOP ============================== */
    var lastT = performance.now() / 1000, menuAngle = 0;
    function frame() {
      requestAnimationFrame(frame);
      var now = performance.now() / 1000;
      var dt = Math.min(0.05, now - lastT);
      lastT = now;
      try {
        if (window.VR) VR.update(dt);
        if (state === 'playing') {
          matchClock += dt;
          matchTime -= dt;
          if (matchTime <= 0) { matchTime = 0; endMatch(sortedScores()[0]); }
          bots.forEach(function (b) { updateBot(b, dt); });
          updateHUD();
        } else if (state === 'menu' || state === 'ended') {
          // slow cinematic orbit around the city centre
          menuAngle += dt * 0.045;
          var r = 122;
          camera.position.set(Math.cos(menuAngle) * r, 54 + Math.sin(menuAngle * 0.7) * 5, Math.sin(menuAngle) * r);
          camera.lookAt(0, 10, 0);
          bots.forEach(function (b) { if (state === 'menu') updateBot(b, dt); });
          // Prévia do personagem girando na aba INÍCIO do menu.
          if (charRenderer && charGrp && state === 'menu' && $('paneHome').classList.contains('active')) {
            charGrp.rotation.y += dt * 0.9;
            charGrp.position.y = Math.abs(Math.sin(now * 2.2)) * 0.04;
            charGrp.userData.legL.rotation.x = Math.sin(now * 2.2) * 0.16;
            charGrp.userData.legR.rotation.x = -Math.sin(now * 2.2) * 0.16;
            charRenderer.render(charScene, charCam);
          }
        }
        if (state === 'playing' || state === 'paused') {
          if (state === 'playing') updatePlayer(dt, now);
          else { camera.position.set(player.pos.x, player.pos.y + player.eyeH, player.pos.z); camera.rotation.y = player.yaw; camera.rotation.x = player.pitch; }
        }
        updatePickups(dt);
        updateTracers(dt);
        updateParticles(dt);
        updateProjs(dt);
        updateZones(dt);
        updateFx(dt);
        // HUD transient effects
        if (hitT > 0) { hitT -= dt; hitEl.style.opacity = hitT > 0 ? 1 : 0; if (hitT <= 0) hitEl.classList.remove('kill'); }
        if (vinT > 0) { vinT -= dt; vinEl.style.opacity = Math.max(0, vinT * 1.1); }
        else if (player.hp <= 30 && player.alive && state === 'playing') vinEl.style.opacity = 0.35 + Math.sin(now * 5) * 0.12;
        else vinEl.style.opacity = 0;
        if (dirT > 0) { dirT -= dt; if (dirT <= 0) dirEl.style.opacity = 0; }
        if (centerMsgT > 0) { centerMsgT -= dt; if (centerMsgT <= 0) centerMsgEl.style.opacity = 0; }
        if ((state === 'playing') && Math.floor(now * 8) !== Math.floor((now - dt) * 8)) { drawMinimap(); if (!(window.VR && VR.active)) renderWeaponBar(); if (bigMapOn) drawMapOn($('bigMap').getContext('2d'), 640, true); }
        flash.material.opacity = Math.max(0, flash.material.opacity - dt * 16);
        if (window.FX) FX.update(dt);
        if (window.VR && VR.active) VR.render(); else renderer.render(scene, camera);
      } catch (err) {
        var b = $('errBox');
        b.style.display = 'block';
        b.textContent = 'Erro no jogo: ' + err.message;
      }
    }
    renderWeaponBar();
    buildMapMenu();
    syncMapUI();
    drawMenuMap();
    initCharPreview();
    renderSkins();
    updateHUD();
    frame();
