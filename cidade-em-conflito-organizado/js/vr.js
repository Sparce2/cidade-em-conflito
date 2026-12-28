'use strict';
/* Modo VR (tela dividida + giroscópio) e controle PS4.
   Carregado depois de jogo.js e usa as variáveis globais do jogo. */
(function () {
  var EYE_TAN = 1.2, IPD = 0.064, SCREEN_TO_LENS = 42;
  // look: 0 = giroscópio + controle, 1 = só giroscópio, 2 = só controle
  var cfg = { lens: 63, dist: 1, look: 0, offsetY: 0, fov: 100, ipd: 64, quality: 1, shadows: 1, hud: 100 };
  try { Object.assign(cfg, JSON.parse(localStorage.getItem('vrCfg') || '{}')); } catch (e) {}
  // Dentro do app QuestVR, os ajustes do app têm prioridade.
  if (window.APP_CFG) {
    Object.assign(cfg, window.APP_CFG);
    mouseSens = cfg.sens; invertY = cfg.invertY > 0.5;
    if (!cfg.shadows) sun.castShadow = false;
    else if (cfg.quality >= 3) { sun.shadow.mapSize.set(4096, 4096); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } renderer.shadowMap.needsUpdate = true; }
  }
  EYE_TAN = Math.tan(cfg.fov * Math.PI / 360); IPD = cfg.ipd / 1000;
  var LOOK_NAMES = ['giroscópio + controle', 'só giroscópio', 'só controle'];
  function useGyro() { return cfg.look !== 2 && !!orient; }
  function saveCfg() { try { localStorage.setItem('vrCfg', JSON.stringify(cfg)); } catch (e) {} }

  var VR = window.VR = { active: false };
  var orient = null, turn = 0, tilt = 0, recenterPending = true;

  /* ---------- giroscópio ---------- */
  var zee = new THREE.Vector3(0, 0, 1), eul = new THREE.Euler(), q0 = new THREE.Quaternion();
  var q1 = new THREE.Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2);
  var headQ = new THREE.Quaternion(), tmpQ = new THREE.Quaternion(), headReady = false, headE = new THREE.Euler(0, 0, 0, 'YXZ');
  /* Aceita todas as fontes do sensor: alguns Androids só mandam
     deviceorientationabsolute, outros mandam alpha vazio (sem bússola)
     mas com beta/gamma válidos, e dentro de alguns apps só o
     devicemotion chega. Antes, alpha vazio = câmera parada. */
  var lastAlpha = 0, gotAbsolute = false, lastMotionT = 0;
  function onOrient(e, absolute) {
    if (e.beta === null && e.gamma === null && e.alpha === null) return;
    if (gotAbsolute && !absolute) return; // absoluto tem prioridade
    if (absolute) gotAbsolute = true;
    if (e.alpha !== null && e.alpha !== undefined) lastAlpha = e.alpha;
    orient = {
      alpha: (e.alpha === null || e.alpha === undefined) ? lastAlpha : e.alpha,
      beta: e.beta || 0,
      gamma: e.gamma || 0
    };
    VR.sensor = absolute ? 'absoluto' : 'relativo';
  }
  window.addEventListener('deviceorientationabsolute', function (e) { onOrient(e, true); });
  window.addEventListener('deviceorientation', function (e) { onOrient(e, false); });
  window.addEventListener('devicemotion', function (e) {
    var rr = e.rotationRate;
    if (!rr || (rr.alpha === null && rr.beta === null && rr.gamma === null)) return;
    var now = performance.now(), dt = lastMotionT ? Math.min(0.1, (now - lastMotionT) / 1000) : 0;
    lastMotionT = now;
    if (orient && VR.sensor !== 'movimento') {
      // Com orientação válida, o movimento só completa o alpha que falta.
      lastAlpha = (lastAlpha - (rr.alpha || 0) * dt + 360) % 360;
      return;
    }
    // Sem orientação nenhuma: integra a velocidade de giro (graus/s).
    if (!orient) orient = { alpha: lastAlpha, beta: 90, gamma: 0 };
    orient.alpha = lastAlpha = (orient.alpha - (rr.alpha || 0) * dt + 360) % 360;
    orient.beta = Math.max(-180, Math.min(180, orient.beta + (rr.beta || 0) * dt));
    orient.gamma = Math.max(-90, Math.min(90, orient.gamma + (rr.gamma || 0) * dt));
    VR.sensor = 'movimento';
  });
  function readHead() {
    if (!orient) return false;
    var r = Math.PI / 180;
    var angle = (screen.orientation ? screen.orientation.angle : window.orientation || 0) * r;
    eul.set(orient.beta * r, orient.alpha * r, -orient.gamma * r, 'YXZ');
    tmpQ.setFromEuler(eul).multiply(q1).multiply(q0.setFromAxisAngle(zee, -angle));
    if (!headReady) { headQ.copy(tmpQ); headReady = true; }
    else headQ.slerp(tmpQ, 0.55); // suaviza tremida sem atrasar a cabeça
    headE.setFromQuaternion(headQ, 'YXZ');
    return true;
  }
  function recenter() {
    // Mantém o personagem olhando para onde já olhava.
    if (readHead()) { turn = player.yaw - headE.y; tilt = 0; recenterPending = false; }
  }
  // Centralizar pelo aplicativo (toque duplo na tela ou botão de volume):
  // a direção para onde a cabeça está olhando vira a frente do jogo.
  VR.recenter = function () {
    headReady = false;
    if (readHead()) {
      turn = player.yaw - headE.y; tilt = -headE.x; recenterPending = false;
    } else recenterPending = true;
    if (typeof centerMsg === 'function') centerMsg('CENTRALIZADO', 1.2);
  };

  /* ---------- menu dentro do VR ---------- */
  var menuSel = 0, gazeT = 0, gazeItem = -1, stickNavT = 0;
  function vrMenuOpen() { return VR.active && (state === 'menu' || state === 'ended'); }
  function menuItems() {
    return [
      { label: state === 'ended' ? 'JOGAR DE NOVO' : 'JOGAR', value: 'solo · 20 abates' },
      { label: 'MAPA', value: '◀ ' + MAP_INFO[currentMap].name + ' ▶' },
      { label: 'ELEMENTO', value: '◀ ' + ELEMENTS[selElement].name + ' ▶' },
      { label: 'CÂMERA', value: '◀ ' + LOOK_NAMES[cfg.look] + ' ▶' },
      { label: 'CENTRALIZAR VISÃO', value: 'volume+ / toque duplo' }
    ];
  }
  function menuMove(dir) {
    var n = menuItems().length;
    menuSel = (menuSel + dir + n) % n;
    gazeT = 0; gazeItem = -1;
    if (typeof tone === 'function') tone(520, 640, 0.06, 'sine', 0.12);
  }
  function menuChange(dir) {
    if (menuSel === 1) {
      setMap(currentMap === 'city' ? 'forest' : 'city');
      if (typeof tone === 'function') tone(660, 990, 0.1, 'sine', 0.2);
    } else if (menuSel === 2) {
      var n = ELEMENTS.length;
      selectElement((selElement + dir + n) % n);
      if (typeof tone === 'function') tone(660, 990, 0.1, 'sine', 0.2);
    } else if (menuSel === 3) {
      cfg.look = (cfg.look + dir + 3) % 3;
      recenterPending = true; saveCfg();
      if (typeof centerMsg === 'function') centerMsg('CÂMERA: ' + LOOK_NAMES[cfg.look].toUpperCase(), 1.6);
    } else menuConfirm();
  }
  function menuConfirm() {
    if (menuSel === 0) startMatch();
    else if (menuSel === 4) VR.recenter();
    else menuChange(1);
  }
  /* Sem controle: inclinar a cabeça para cima/baixo escolhe o item e
     segurar o olhar parado confirma (anel de progresso no centro). */
  function updateGaze(dt) {
    if (!vrMenuOpen() || pad() || !useGyro()) { gazeT = 0; gazeItem = -1; return; }
    var pitch = headE.x + tilt;
    var idx = Math.max(0, Math.min(menuItems().length - 1, Math.round((0.36 - pitch) / 0.18)));
    if (idx !== gazeItem) { gazeItem = idx; menuSel = idx; gazeT = 0; return; }
    gazeT += dt;
    if (gazeT >= 1.5) { gazeT = 0; gazeItem = -1; menuConfirm(); }
  }

  /* Chamado pelo loop do jogo antes de atualizar o jogador. */
  VR.update = function (dt) {
    pollPad(dt);
    updateGaze(dt);
    if (!VR.active || cfg.look === 2 || !readHead()) return;
    if (recenterPending) recenter();
    player.yaw = yawTarget = headE.y + turn;
    player.pitch = pitchTarget = Math.max(-1.35, Math.min(1.35, headE.x + tilt));
  };

  /* ---------- HUD em 3D ---------- */
  var cv = document.createElement('canvas'); cv.width = cv.height = 1024;
  var g = cv.getContext('2d');
  var hudTex = new THREE.CanvasTexture(cv); hudTex.colorSpace = THREE.SRGBColorSpace;
  var hud = new THREE.Mesh(new THREE.PlaneGeometry(2, 2),
    new THREE.MeshBasicMaterial({ map: hudTex, transparent: true, depthTest: false, depthWrite: false, fog: false }));
  hud.position.set(0, 0, -1.6); hud.renderOrder = 999; hud.visible = false;
  camera.add(hud);
  var hudKey = '', frameNo = 0, fps = 0, fpsCount = 0, fpsAt = 0, frozen = false;
  /* O HUD é uma textura grande: só redesenha e reenvia quando algo muda. */
  function updateHud(now) {
    var key = [state, player.alive, Math.ceil(player.hp), Math.ceil(player.shieldHp), player.ammo, player.reserve,
      player.reloading, Math.ceil(player.respawnT), player.kills, $('leadKills').textContent, $('timer').textContent,
      $('energyTxt').textContent, centerMsgT > 0 && centerMsgEl.textContent, Math.ceil(Math.max(0, vinT) * 4),
      hitT > 0, !!pad(), !!orient, cfg.look, fps, menuSel, currentMap, selElement,
      Math.round(gazeT * 8), state === 'playing' ? Math.floor(now / 250) : 0].join('|');
    if (key !== hudKey) { hudKey = key; drawHud(); }
  }
  /* Cenário parado não precisa recalcular a posição a cada quadro. */
  function freezeWorld() {
    if (frozen) return;
    frozen = true;
    [cityGroup, forestGroup].forEach(function (group) {
      group.updateMatrixWorld(true);
      group.traverse(function (o) { o.matrixAutoUpdate = false; });
    });
  }

  function text(s, x, y, size, color, align) {
    g.font = '700 ' + size + 'px sans-serif'; g.textAlign = align || 'center';
    g.lineWidth = size / 7; g.strokeStyle = 'rgba(0,0,0,.75)'; g.strokeText(s, x, y);
    g.fillStyle = color || '#fff'; g.fillText(s, x, y);
  }
  function box(y, h) {
    g.fillStyle = 'rgba(16,20,30,.82)';
    g.beginPath(); g.roundRect(162, y, 700, h, 40); g.fill();
  }
  function drawHud() {
    g.clearRect(0, 0, 1024, 1024);
    if (fps) text(fps + ' FPS', 512, 170, 26, '#8ce99a');
    if (state === 'playing' && player.alive) {
      g.strokeStyle = '#fff'; g.lineWidth = 4;
      g.beginPath(); g.arc(512, 512, 10, 0, 7); g.stroke();
      text('VIDA ' + Math.ceil(player.hp), 230, 760, 38, player.hp <= 30 ? '#ff6b60' : '#fff', 'left');
      text('ESCUDO ' + Math.ceil(Math.max(0, player.shieldHp)), 230, 810, 32, '#7ee7ff', 'left');
      text(player.reloading ? 'RECARREGANDO' : player.ammo + ' / ' + player.reserve, 794, 760, 38, '#ffd27a', 'right');
      text($('energyTxt').textContent, 794, 810, 24, '#c9b6ff', 'right');
      text($('timer').textContent + '   você ' + player.kills + ' · líder ' + $('leadKills').textContent, 512, 215, 32);
      g.globalAlpha = 0.85; g.drawImage($('minimap'), 447, 830, 130, 130); g.globalAlpha = 1;
      if (centerMsgT > 0) text(centerMsgEl.textContent, 512, 400, 30, '#ffb020');
      if (vinT > 0) { g.strokeStyle = 'rgba(255,40,40,' + Math.min(0.8, vinT * 1.5) + ')'; g.lineWidth = 26; g.strokeRect(180, 180, 664, 664); }
      if (hitT > 0) text('✕', 512, 528, 46, '#ff5252');
    } else if (state === 'playing') {
      box(410, 190); text('VOCÊ CAIU', 512, 490, 58, '#ff7a70');
      text('voltando em ' + Math.max(0, Math.ceil(player.respawnT)) + 's', 512, 555, 34);
    } else if (state === 'paused') {
      box(360, 300); text('PAUSADO', 512, 440, 60);
      text('✕ ou OPTIONS: continuar', 512, 520, 34); text('○: voltar ao menu', 512, 575, 34);
    } else {
      // Menu principal dentro do VR: painel com opções selecionáveis.
      box(150, 724);
      text(state === 'ended' ? $('endTitle').textContent : 'CIDADE EM CONFLITO', 512, 238, 54, '#ffb020');
      text('mata-mata · 20 abates em 5 min · mapa ' + MAP_INFO[currentMap].name + ' · elemento ' + ELEMENTS[selElement].name, 512, 282, 25, '#c6cede');
      var items = menuItems();
      items.forEach(function (it, i) {
        var y = 356 + i * 82, sel = i === menuSel;
        if (sel) {
          g.fillStyle = 'rgba(255,176,32,.22)';
          g.beginPath(); g.roundRect(212, y - 36, 600, 72, 18); g.fill();
          g.strokeStyle = '#ffb020'; g.lineWidth = 4;
          g.beginPath(); g.roundRect(212, y - 36, 600, 72, 18); g.stroke();
        }
        text((sel ? '▶ ' : '') + it.label, 248, y + 12, sel ? 38 : 33, sel ? '#ffffff' : '#c6cede', 'left');
        text(it.value, 776, y + 10, 25, sel ? '#ffd27a' : '#8d99b0', 'right');
      });
      text(pad()
        ? 'direcional/analógico: escolher · ◀ ▶: trocar · ✕: confirmar'
        : 'incline a cabeça p/ escolher e segure o olhar p/ confirmar', 512, 792, 25, '#aab6cc');
      text('SHARE + direcional: lentes · SHARE + △: câmera · volume+: centralizar', 512, 830, 22, '#8d99b0');
      if (gazeT > 0) { // anel do olhar fixo
        g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 7;
        g.beginPath(); g.arc(512, 512, 34, 0, 7); g.stroke();
        g.strokeStyle = '#ffb020';
        g.beginPath(); g.arc(512, 512, 34, -Math.PI / 2, -Math.PI / 2 + Math.min(1, gazeT / 1.5) * Math.PI * 2); g.stroke();
      }
      if (VR.active && cfg.look !== 2 && !orient)
        text('SEM GIROSCÓPIO: abra no Chrome e permita Sensores de movimento', 512, 880, 25, '#ff8a70');
    }
    hudTex.needsUpdate = true;
  }

  /* ---------- estéreo + distorção das lentes ---------- */
  // Resolução dinâmica: cai um pouco quando a cena pesa e volta quando sobra folga.
  var scale = 1, frames = 0, since = 0;
  function autoResolution(now) {
    frames++;
    if (now - since < 700) return;
    var rate = frames * 1000 / (now - since);
    frames = 0; since = now;
    if (cfg.dynRes !== undefined && cfg.dynRes < 0.5) scale = 1;
    else if (rate < 48) scale = Math.max(0.6, scale - 0.1);
    else if (rate > 56) scale = Math.min(1, scale + 0.05);
    applyScale();
  }
  function applyScale() {
    lensMat.uniforms.scale.value = scale;
    (targets || []).forEach(function (t) {
      var s = Math.round(t.width * scale);
      t.viewport.set(0, 0, s, s); t.scissor.set(0, 0, s, s);
    });
  }
  var targets = null, lensScene = new THREE.Scene(), lensCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  var lensMat = new THREE.ShaderMaterial({
    uniforms: { map: { value: null }, view: { value: new THREE.Vector2() }, center: { value: new THREE.Vector2() }, k: { value: new THREE.Vector2() }, scale: { value: 1 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: [
      'uniform sampler2D map; uniform vec2 view; uniform vec2 center; uniform vec2 k; uniform float scale; varying vec2 vUv;',
      'void main(){',
      '  vec2 p = (vUv * view - center) / ' + SCREEN_TO_LENS.toFixed(1) + ';',
      '  float r2 = dot(p, p);',
      '  vec2 t = 0.5 + p * (1.0 + k.x * r2 + k.y * r2 * r2) / ' + (2 * EYE_TAN).toFixed(2) + ';',
      '  if (t.x < 0.0 || t.x > 1.0 || t.y < 0.0 || t.y > 1.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }',
      '  gl_FragColor = texture2D(map, t * scale);',
      '  #include <tonemapping_fragment>',
      '  #include <colorspace_fragment>',
      '}'].join('\n'),
    depthTest: false, depthWrite: false
  });
  lensScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), lensMat));

  var size = new THREE.Vector2(), basePos = new THREE.Vector3(), right = new THREE.Vector3();
  VR.render = function () {
    if (!targets) {
      var s = Math.min(2560, renderer.capabilities.maxTextureSize,
        Math.round(window.innerHeight * (window.devicePixelRatio || 1) * [0.7, 0.85, 1, 1.25, 1.5][Math.round(cfg.quality)]));
      targets = [0, 1].map(function () { return new THREE.WebGLRenderTarget(s, s, { samples: cfg.quality >= 3 ? 4 : (cfg.quality >= 2 ? 2 : 0), type: THREE.HalfFloatType }); });
      applyScale();
    }
    var now = performance.now();
    fpsCount++; frameNo++;
    if (now - fpsAt >= 1000) { fps = cfg.fps ? Math.round(fpsCount * 1000 / (now - fpsAt)) : 0; fpsCount = 0; fpsAt = now; }
    updateHud(now);
    freezeWorld();
    autoResolution(now);

    var inGame = state === 'playing' || state === 'paused';
    var fov = camera.fov, aspect = camera.aspect, rz = camera.rotation.z, gunX = gunGrp.position.x, gunVisible = gunGrp.visible;
    // Nos menus a câmera também segue a cabeça.
    if (!inGame && !useGyro()) { camera.position.set(player.pos.x, 7, player.pos.z); camera.rotation.set(0, player.yaw, 0); }
    if (useGyro()) {
      if (!inGame) { camera.position.set(player.pos.x, 7, player.pos.z); camera.rotation.set(headE.x, headE.y + turn, headE.z); }
      else camera.rotation.z = headE.z;
    }
    var zoom = aiming && curWeapon === 3 && state === 'playing' ? 2.5 : 1;
    camera.fov = 2 * Math.atan(EYE_TAN / zoom) * 180 / Math.PI; camera.aspect = 1; camera.updateProjectionMatrix();
    gunGrp.visible = state === 'playing' && player.alive && zoom === 1;

    basePos.copy(camera.position);
    right.set(1, 0, 0).applyQuaternion(camera.quaternion);
    for (var i = 0; i < 2; i++) {
      var shift = (i ? 0.5 : -0.5) * IPD;
      camera.position.copy(basePos).addScaledVector(right, shift);
      // Arma e HUD são filhos da câmera: compensar para terem profundidade.
      gunGrp.position.x = gunX - shift; hud.position.x = -shift;
      hud.visible = true; hud.scale.setScalar(cfg.hud / 100);
      // O segundo olho reaproveita as posições já calculadas.
      if (i) { scene.matrixWorldAutoUpdate = false; camera.updateMatrixWorld(true); }
      renderer.setRenderTarget(targets[i]);
      renderer.render(scene, camera);
    }
    hud.visible = false;
    scene.matrixWorldAutoUpdate = true;
    camera.position.copy(basePos); camera.rotation.z = rz; camera.fov = fov; camera.aspect = aspect; camera.updateProjectionMatrix();
    gunGrp.position.x = gunX; gunGrp.visible = gunVisible;

    renderer.setRenderTarget(null);
    renderer.getSize(size);
    var halfMm = size.x / 150 * 25.4 / 2, hMm = size.y / 150 * 25.4;
    renderer.setScissorTest(true);
    for (var e = 0; e < 2; e++) {
      renderer.setViewport(e * size.x / 2, 0, size.x / 2, size.y);
      renderer.setScissor(e * size.x / 2, 0, size.x / 2, size.y);
      lensMat.uniforms.map.value = targets[e].texture;
      lensMat.uniforms.view.value.set(halfMm, hMm);
      lensMat.uniforms.center.value.set(e ? cfg.lens / 2 : halfMm - cfg.lens / 2, hMm / 2 + cfg.offsetY);
      lensMat.uniforms.k.value.set(0.34 * cfg.dist, 0.55 * cfg.dist);
      renderer.render(lensScene, lensCam);
    }
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, size.x, size.y);
  };

  /* ---------- controle PS4 (Gamepad API, mapeamento padrão) ---------- */
  var BTN = { CROSS: 0, CIRCLE: 1, SQUARE: 2, TRIANGLE: 3, L1: 4, R1: 5, L2: 6, R2: 7, SHARE: 8, OPTIONS: 9, L3: 10, R3: 11, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };
  var prev = [], moved = false;
  var ACTIONS = [0, 1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15];
  /* Ajustes > Botões: cfg['b' + ação] = posição, em ACTIONS, do botão físico escolhido. */
  function remap(raw) {
    var out = raw.slice();
    ACTIONS.forEach(function (action, i) {
      var chosen = cfg['b' + action];
      out[action] = raw[ACTIONS[chosen === undefined ? i : Math.round(chosen)]];
    });
    return out;
  }
  function pad() {
    var list = navigator.getGamepads ? navigator.getGamepads() : [];
    for (var i = 0; i < list.length; i++) if (list[i] && list[i].connected) return list[i];
    return null;
  }
  function axis(v) { return Math.abs(v) < (cfg.deadzone === undefined ? 0.15 : cfg.deadzone / 100) ? 0 : v; }

  function pollPad(dt) {
    var p = pad();
    if (!p) {
      if (prev.length) { prev = []; firing = aiming = touchCrouch = jumpHeld = false; stickVec.x = stickVec.y = 0; }
      return;
    }
    var raw = p.buttons.map(function (b) { return b.pressed || b.value > 0.4; });
    var playing = state === 'playing';
    // Calibração (SHARE) e menus usam os botões físicos; a partida usa o remapeamento.
    var now = playing && !raw[BTN.SHARE] ? remap(raw) : raw.slice();
    if (!playing && cfg.confirm === 1) { now[0] = raw[1]; now[1] = raw[0]; }
    function down(i) { return now[i] && !prev[i]; }
    function up(i) { return !now[i] && prev[i]; }

    // Analógico esquerdo anda (até o fim = correr).
    var l = cfg.swapSticks ? 2 : 0, r = 2 - l;
    var x = axis(p.axes[l]), y = axis(p.axes[l + 1]);
    if (x || y) { stickVec.x = x; stickVec.y = y; moved = true; }
    else if (moved) { stickVec.x = stickVec.y = 0; moved = false; }

    // Analógico direito gira. Em VR, só na horizontal: a cabeça cuida do resto.
    var rx = axis(p.axes[r]), ry = axis(p.axes[r + 1]);
    if (state === 'playing') {
      var speed = 2.8 * mouseSens * (aiming ? 0.45 : 1) * dt;
      if (VR.active && useGyro()) {
        if (cfg.look === 0) {
          turn -= rx * speed;
          tilt = Math.max(-1, Math.min(1, tilt - (invertY ? -ry : ry) * speed * 0.6));
        }
      } else if (!VR.active || cfg.look === 2) {
        yawTarget -= rx * speed;
        pitchTarget = Math.max(-1.35, Math.min(1.35, pitchTarget - (invertY ? -ry : ry) * speed * 0.7));
      }
    }

    if (now[BTN.SHARE]) { // calibração das lentes
      if (down(BTN.LEFT)) cfg.lens = Math.max(54, cfg.lens - 1);
      if (down(BTN.RIGHT)) cfg.lens = Math.min(74, cfg.lens + 1);
      if (down(BTN.UP)) cfg.dist = Math.min(1.6, cfg.dist + 0.1);
      if (down(BTN.DOWN)) cfg.dist = Math.max(0, cfg.dist - 0.1);
      if (down(BTN.TRIANGLE)) { cfg.look = (cfg.look + 1) % 3; recenterPending = true; centerMsg('CÂMERA: ' + LOOK_NAMES[cfg.look].toUpperCase(), 2); }
      saveCfg();
      firing = false;
    } else if (vrMenuOpen()) {
      // Menu VR: direcional/analógico escolhe, ◀ ▶ troca o valor, ✕ confirma.
      if (down(BTN.UP)) menuMove(-1);
      if (down(BTN.DOWN)) menuMove(1);
      if (down(BTN.LEFT)) menuChange(-1);
      if (down(BTN.RIGHT)) menuChange(1);
      stickNavT -= dt;
      var sy = axis(p.axes[l + 1]), sx = axis(p.axes[l]);
      if (stickNavT <= 0 && Math.abs(sy) > 0.55) { menuMove(sy > 0 ? 1 : -1); stickNavT = 0.28; }
      else if (stickNavT <= 0 && Math.abs(sx) > 0.55) { menuChange(sx > 0 ? 1 : -1); stickNavT = 0.28; }
      stickVec.x = stickVec.y = 0; moved = false;
    } else if (down(BTN.LEFT)) recenter();

    if (state === 'playing') {
      if (down(BTN.R2)) { audioInit(); firing = true; }
      if (up(BTN.R2)) firing = false;
      if (down(BTN.L2)) aiming = cfg.aimToggle ? !aiming : true;
      if (up(BTN.L2) && !cfg.aimToggle) aiming = false;
      if (down(BTN.CROSS)) { jumpBufferT = 0.13; jumpHeld = true; }
      if (up(BTN.CROSS)) jumpHeld = false;
      if (down(BTN.CIRCLE)) touchCrouch = true;
      if (up(BTN.CIRCLE)) touchCrouch = false;
      if (down(BTN.SQUARE)) startReload();
      if (down(BTN.TRIANGLE) && !now[BTN.SHARE]) switchWeapon(nextWeaponIdx(1));
      if (down(BTN.L3)) touchDash();
      if (down(BTN.L1)) castPower(0);
      if (down(BTN.R1)) castPower(1);
      if (!now[BTN.SHARE]) {
        if (down(BTN.UP)) castPower(2);
        if (down(BTN.DOWN)) castPower(3);
        if (down(BTN.RIGHT)) switchWeapon(nextWeaponIdx(-1));
      }
      if (down(BTN.R3)) castPower(4);
      if (down(BTN.OPTIONS)) pauseGame();
    } else if (state === 'paused') {
      if (down(BTN.CROSS) || down(BTN.OPTIONS)) resumeGame();
      else if (down(BTN.CIRCLE)) $('btnToMenu').click();
    } else if (down(BTN.CROSS)) { if (vrMenuOpen()) menuConfirm(); else startMatch(); }
    prev = now;
  }

  /* ---------- entrar / sair ---------- */
  function pixelRatio() { return Math.min(window.devicePixelRatio || 1, cfg.quality < 2 ? 1.5 : 3); }
  var btn = document.getElementById('btnVR'), exit = document.getElementById('btnVRExit');
  var oldRatio = 1;
  function enter() {
    audioInit();
    var D = window.DeviceOrientationEvent, M = window.DeviceMotionEvent;
    if (D && D.requestPermission) D.requestPermission().catch(function () {});
    if (M && M.requestPermission) M.requestPermission().catch(function () {});
    var el = document.documentElement;
    if (el.requestFullscreen) el.requestFullscreen().then(function () {
      if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(function () {});
    }).catch(function () {});
    if (navigator.wakeLock) navigator.wakeLock.request('screen').catch(function () {});
    oldRatio = renderer.getPixelRatio();
    renderer.setPixelRatio(pixelRatio());
    VR.active = true; recenterPending = true;
    document.body.classList.add('vr');
  }
  function leave() {
    VR.active = false;
    document.body.classList.remove('vr');
    renderer.setPixelRatio(oldRatio);
    if (targets) { targets.forEach(function (t) { t.dispose(); }); targets = null; }
    if (document.fullscreenElement) document.exitFullscreen().catch(function () {});
  }
  // Sem controle: tocar na tela começa a partida; segurar atira.
  var view = document.getElementById('game');
  view.addEventListener('pointerdown', function () {
    if (!VR.active) return;
    if (state === 'playing') firing = true;
    else if (state === 'paused') resumeGame();
    else startMatch();
  });
  ['pointerup', 'pointercancel'].forEach(function (n) {
    view.addEventListener(n, function () { if (VR.active) firing = false; });
  });
  btn.addEventListener('click', enter);
  exit.addEventListener('click', leave);
  window.addEventListener('resize', function () { if (targets) { targets.forEach(function (t) { t.dispose(); }); targets = null; } });
})();

/* Menu inicial novo (js/menu.js), carregado junto com o VR. */
(function () {
  var sc = document.createElement('script');
  sc.src = 'js/menu.js';
  document.body.appendChild(sc);
})();
