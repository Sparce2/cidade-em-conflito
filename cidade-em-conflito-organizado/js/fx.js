'use strict';
/* Otimização, gráficos e jogabilidade. Carregado depois de jogo.js. */
(function () {
  var opts = window.APP_CFG || {};
  var aimHelp = opts.aimHelp === undefined || opts.aimHelp > 0.5;

  /* ================= MATERIAIS LEVES ================= */
  // Lambert custa bem menos por pixel que Standard e tem o mesmo visual "blocado".
  var lite = new Map(), shared = new Map();
  function toLite(m) {
    if (!m || !m.isMeshStandardMaterial) return m;
    var out = lite.get(m);
    if (!out) {
      out = new THREE.MeshLambertMaterial({
        color: m.color, map: m.map, emissive: m.emissive, emissiveIntensity: m.emissiveIntensity,
        emissiveMap: m.emissiveMap, flatShading: m.flatShading, transparent: m.transparent,
        opacity: m.opacity, side: m.side
      });
      lite.set(m, out);
    }
    return out;
  }
  function lighten(root) {
    root.traverse(function (o) {
      if (!o.isMesh) return;
      o.material = Array.isArray(o.material) ? o.material.map(toLite) : toLite(o.material);
    });
  }

  /* Janelas acesas que brilham à noite: emissivo tirado da própria fachada. */
  function glowingWindows(mat) {
    var img = mat.map && mat.map.image;
    if (!img || !img.getContext) return;
    var cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height;
    var g = cv.getContext('2d'); g.drawImage(img, 0, 0);
    var data = g.getImageData(0, 0, cv.width, cv.height), d = data.data;
    for (var i = 0; i < d.length; i += 4) {
      if (!(d[i] > 225 && d[i + 1] > 185)) d[i] = d[i + 1] = d[i + 2] = 0;
    }
    g.putImageData(data, 0, 0);
    mat.emissiveMap = new THREE.CanvasTexture(cv); mat.emissiveMap.colorSpace = THREE.SRGBColorSpace;
    mat.emissive.set(0xffffff); mat.emissiveIntensity = 0.85;
    mat.map.anisotropy = 4;
  }
  facadeMats.forEach(glowingWindows);

  /* ================= JUNTAR O CENÁRIO PARADO ================= */
  function signature(m) {
    var key = [m.type, m.color && m.color.getHex(), m.map && m.map.uuid, m.emissive && m.emissive.getHex(),
      m.emissiveIntensity, m.flatShading, m.side].join('|');
    if (!shared.has(key)) shared.set(key, m);
    return shared.get(key);
  }
  // Recorta um grupo de faces (um material) de uma geometria.
  function slice(geo, start, count) {
    var out = new THREE.BufferGeometry();
    ['position', 'normal', 'uv'].forEach(function (name) {
      var a = geo.attributes[name];
      out.setAttribute(name, new THREE.BufferAttribute(
        a.array.slice(start * a.itemSize, (start + count) * a.itemSize), a.itemSize));
    });
    return out;
  }
  function merge(group) {
    group.updateMatrixWorld(true);
    var buckets = new Map(), used = [];
    group.traverse(function (o) {
      if (!o.isMesh || o.isInstancedMesh) return;
      var mats = Array.isArray(o.material) ? o.material : [o.material];
      if (mats.some(function (m) { return m.transparent; })) return;
      var geo = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      if (!geo.attributes.normal || !geo.attributes.uv) return;
      geo.applyMatrix4(o.matrixWorld);
      var p = o.getWorldPosition(new THREE.Vector3());
      // Blocos de 140 m: o que está fora da visão continua sendo descartado.
      var cell = Math.floor(p.x / 140) + ',' + Math.floor(p.z / 140);
      var parts = Array.isArray(o.material) ? geo.groups : [{ start: 0, count: geo.attributes.position.count, materialIndex: 0 }];
      parts.forEach(function (part) {
        var mat = signature(mats[part.materialIndex]);
        var key = mat.uuid + cell;
        if (!buckets.has(key)) buckets.set(key, { mat: mat, list: [] });
        buckets.get(key).list.push(slice(geo, part.start, part.count));
      });
      used.push(o);
    });
    used.forEach(function (o) { o.parent.remove(o); });
    buckets.forEach(function (b) {
      var mesh = new THREE.Mesh(THREE.BufferGeometryUtils.mergeGeometries(b.list), b.mat);
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
    });
  }
  lighten(scene);
  merge(cityGroup);
  merge(forestGroup);

  /* ================= SOMBRAS ================= */
  // O cenário não se mexe: a sombra é calculada uma vez por mapa.
  renderer.shadowMap.autoUpdate = false;
  function bakeShadows() { renderer.shadowMap.needsUpdate = true; }
  bots.forEach(function (b) { b.grp.traverse(function (o) { o.castShadow = false; }); });
  bakeShadows();

  // Personagens ganham uma sombra redonda (uma única ordem de desenho para todos).
  function radial(stops) {
    var cv = document.createElement('canvas'); cv.width = cv.height = 64;
    var g = cv.getContext('2d'), grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    stops.forEach(function (s) { grd.addColorStop(s[0], s[1]); });
    g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
    var t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
  }
  var blobs = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.5, 1.5),
    new THREE.MeshBasicMaterial({ map: radial([[0, 'rgba(0,0,0,.6)'], [1, 'rgba(0,0,0,0)']]), transparent: true, depthWrite: false }),
    bots.length);
  blobs.frustumCulled = false; scene.add(blobs);
  var dummy = new THREE.Object3D(); dummy.rotation.x = -Math.PI / 2;

  /* ================= CÉU E LUZES ================= */
  var skyMat = new THREE.ShaderMaterial({
    uniforms: { top: { value: new THREE.Color() }, mid: { value: new THREE.Color() }, low: { value: new THREE.Color() }, night: { value: 1 } },
    vertexShader: 'varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: [
      'uniform vec3 top, mid, low; uniform float night; varying vec3 vD;',
      'void main(){',
      '  vec3 d = normalize(vD); float h = max(d.y, 0.0);',
      '  vec3 c = mix(low, mid, smoothstep(0.0, 0.18, h)); c = mix(c, top, smoothstep(0.15, 0.7, h));',
      '  float s = max(dot(d, normalize(vec3(150.0, 60.0, -90.0))), 0.0);',
      '  c += vec3(1.0, 0.55, 0.25) * (pow(s, 600.0) * 3.0 + pow(s, 8.0) * 0.35);',
      '  vec3 cell = floor(d * 160.0);',
      '  float n = fract(sin(dot(cell, vec3(12.99, 78.23, 37.72))) * 4375.85);',
      '  c += night * step(0.996, n) * smoothstep(0.2, 0.5, h) * (1.0 - smoothstep(0.1, 0.5, length(fract(d * 160.0) - 0.5)));',
      '  gl_FragColor = vec4(c, 1.0);',
      '  #include <tonemapping_fragment>',
      '  #include <colorspace_fragment>',
      '}'].join('\n'),
    side: THREE.BackSide, depthWrite: false, fog: false
  });
  var sky = new THREE.Mesh(new THREE.SphereGeometry(600, 24, 12), skyMat);
  sky.renderOrder = 1000; // depois do cenário: só pinta o que sobrou
  sky.frustumCulled = false; scene.add(sky);
  function themeSky() {
    var u = skyMat.uniforms;
    if (currentMap === 'forest') { u.top.value.set(0x3f78c4); u.mid.value.set(0x9cc7e8); u.low.value.set(0x5c7247); u.night.value = 0; }
    else { u.top.value.set(0x0b1030); u.mid.value.set(0x4a3f73); u.low.value.set(0x3d3a4d); u.night.value = 1; }
  }
  themeSky();

  // Halo nos postes da cidade.
  var lampPos = [];
  for (var i = 0; i <= 5; i++) for (var j = 0; j <= 5; j++) lampPos.push(streetCenter(i) + 7.6, 5.45, streetCenter(j) + 7.6);
  var glowGeo = new THREE.BufferGeometry();
  glowGeo.setAttribute('position', new THREE.Float32BufferAttribute(lampPos, 3));
  cityGroup.add(new THREE.Points(glowGeo, new THREE.PointsMaterial({
    size: 3.4, map: radial([[0, 'rgba(255,210,130,.9)'], [0.3, 'rgba(255,170,80,.35)'], [1, 'rgba(255,150,60,0)']]),
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })));

  /* ================= PLATAFORMAS DE SALTO ================= */
  var PADS = {
    city: [1, 4].reduce(function (l, a) { [1, 4].forEach(function (b) { l.push({ x: streetCenter(a), z: streetCenter(b) + 9 }); }); return l; }, []),
    forest: [{ x: 14, z: 14 }, { x: -14, z: -14 }, { x: 0, z: -78 }, { x: -78, z: 0 }]
  };
  var padMat = new THREE.MeshBasicMaterial({ color: 0x35e0ff, transparent: true, opacity: 0.85, depthWrite: false });
  var padGeo = new THREE.RingGeometry(0.7, 1.5, 32);
  [['city', cityGroup], ['forest', forestGroup]].forEach(function (pair) {
    PADS[pair[0]].forEach(function (p) {
      var m = new THREE.Mesh(padGeo, padMat);
      m.rotation.x = -Math.PI / 2; m.position.set(p.x, 0.3, p.z); pair[1].add(m);
    });
  });
  var padCool = 0;
  function jumpPads(dt) {
    padCool -= dt;
    if (padCool > 0 || state !== 'playing' || !player.alive || !player.grounded) return;
    PADS[currentMap].forEach(function (p) {
      var dx = player.pos.x - p.x, dz = player.pos.z - p.z;
      if (dx * dx + dz * dz > 2.6 || padCool > 0) return;
      padCool = 0.6;
      player.vy = 17; player.grounded = false; jumpCut = true;
      tone(220, 900, 0.3, 'sine', 0.3);
      spawnParticles(p.x, 0.4, p.z, 0x35e0ff, 14, 3);
    });
  }

  /* ================= JOGABILIDADE ================= */
  // Ajuda de mira: desvia o tiro do jogador para um inimigo visível bem perto da mira.
  var shoot = fireHitscan, aim = new THREE.Vector3();
  fireHitscan = function (shooter, origin, dir, mine, weapon) {
    if (mine && aimHelp) {
      var best = 0.9975, target = null; // cerca de 4 graus
      bots.forEach(function (b) {
        if (!b.alive) return;
        aim.set(b.pos.x - origin.x, 1.25 - origin.y, b.pos.z - origin.z);
        var dist = aim.length(), dot = aim.divideScalar(dist).dot(dir);
        if (dot > best && dist < 90 && hasLOS(origin.x, origin.z, b.pos.x, b.pos.z)) { best = dot; target = aim.clone(); }
      });
      // A escopeta só é puxada em parte, para manter o espalhamento.
      if (target) dir = dir.clone().lerp(target, weapon && weapon.pellets > 1 ? 0.5 : 0.85).normalize();
    }
    return shoot(shooter, origin, dir, mine, weapon);
  };

  // Recompensa por abate: vida, munição, energia e sequência.
  var damage = damageEntity, streak = 0;
  damageEntity = function (victim, dmg, attacker, headshot, hitPoint) {
    var was = victim.alive;
    damage(victim, dmg, attacker, headshot, hitPoint);
    if (!was || victim.alive) return;
    if (victim.isPlayer) { streak = 0; return; }
    if (!attacker || !attacker.isPlayer) return;
    streak++;
    player.hp = Math.min(player.maxHp, player.hp + 25);
    var st = player.weapons[curWeapon];
    st.reserve += curW().mag; syncAmmoMirror();
    addEnergy(20);
    if (streak > 1) centerMsg(['', '', 'ABATE DUPLO!', 'ABATE TRIPLO!', 'IMPARÁVEL!'][Math.min(streak, 4)] + ' x' + streak, 1.4);
    updateHUD();
  };

  // Armas mais precisas e rápidas de recarregar; poderes recarregam antes.
  WEAPONS.forEach(function (w) { w.reload *= 0.8; w.spread *= 0.8; });
  POWER_META.forEach(function (p) { p.cd = Math.max(2, Math.round(p.cd * 0.75)); if (p.cost < 100) p.cost = Math.round(p.cost * 0.85); });
  var dash = doDash;
  doDash = function (x, z) {
    var before = dashCoolT;
    dash(x, z);
    if (before <= 0 && dashCoolT > 0) dashCoolT = 1.5;
  };

  /* ================= A CADA QUADRO ================= */
  var lastMap = currentMap, clock = 0;
  window.FX = {
    update: function (dt) {
      if (currentMap !== lastMap) { lastMap = currentMap; themeSky(); bakeShadows(); }
      sky.position.copy(camera.position);
      clock += dt;
      padMat.opacity = 0.55 + Math.sin(clock * 5) * 0.3;
      for (var i = 0; i < bots.length; i++) {
        var b = bots[i];
        dummy.position.set(b.pos.x, b.alive ? 0.27 : -5, b.pos.z); dummy.updateMatrix();
        blobs.setMatrixAt(i, dummy.matrix);
      }
      blobs.instanceMatrix.needsUpdate = true;
      jumpPads(dt);
    }
  };
})();
