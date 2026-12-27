/* ==================== ONLINE P2P — SALA POR CÓDIGO ====================
       Conexão direta entre os navegadores (WebRTC via PeerJS). Quem cria a
       sala é o anfitrião e retransmite as mensagens; cada jogador é a
       autoridade sobre a própria vida/escudo (como no modo solo). */
    var PVP_PREFIX = 'cidadeemconflito-p2p-';
    var NET = {
      on: false, isHost: false, matchActive: false, matchStarting: false,
      peer: null, myId: '', code: '', hostConn: null,
      conns: {}, roster: [], avatars: {}, applying: false, stateTimer: null
    };
    window.netEnts = [];
    function $(id) { return document.getElementById(id); }
    function pvpStatus(txt) { var s = $('pvpStatus'); if (s) s.textContent = txt; }
    function pvpName() { var v = ($('pvpName').value || '').trim(); return v ? v.slice(0, 14) : 'Jogador'; }
    function genCode() {
      var letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ', c = '';
      for (var i = 0; i < 4; i++) c += letters.charAt(Math.floor(Math.random() * letters.length));
      return c;
    }
    function avatarById(id) { return NET.avatars[id] || null; }
    function entById(id) { return id === NET.myId ? player : (NET.avatars[id] || null); }

    /* ---------- transporte ---------- */
    function netBroadcast(msg) { // para todos os outros (anfitrião retransmite)
      if (!NET.on) return;
      if (NET.isHost) {
        Object.keys(NET.conns).forEach(function (pid) { var c = NET.conns[pid]; if (c && c.open) { try { c.send(msg); } catch (e) {} } });
      } else if (NET.hostConn && NET.hostConn.open) {
        try { NET.hostConn.send(msg); } catch (e) {}
      }
    }
    function netSendTo(id, msg) {
      if (!NET.on) return;
      msg.to = id;
      if (id === NET.myId) { handleMsg(msg); return; }
      if (NET.isHost) { var c = NET.conns[id]; if (c && c.open) { try { c.send(msg); } catch (e) {} } }
      else netBroadcast(msg); // convidado: o anfitrião entrega ao destinatário
    }
    function hostRelay(msg, fromId) {
      if (msg.to) {
        if (msg.to === NET.myId) { handleMsg(msg); return; }
        var c = NET.conns[msg.to]; if (c && c.open) { try { c.send(msg); } catch (e) {} }
        return;
      }
      handleMsg(msg);
      Object.keys(NET.conns).forEach(function (pid) {
        if (pid === fromId) return;
        var cc = NET.conns[pid]; if (cc && cc.open) { try { cc.send(msg); } catch (e) {} }
      });
    }

    /* ---------- avatares remotos ---------- */
    function makeAvatar(p) {
      var color = (typeof SKINS !== 'undefined' && SKINS[p.skin]) ? SKINS[p.skin].color : 0x8a93a5;
      var grp = makeBotMesh(color);
      scene.add(grp);
      var nm = nameSprite(p.name, '#ffd9a0'); nm.position.y = 2.35; grp.add(nm);
      var hb = hpSprite(); hb.position.y = 2.12; grp.add(hb); drawHpBar(hb, 1);
      var ent = {
        isPlayer: false, isRemote: true, netId: p.id, name: p.name, hp: 100, maxHp: 100, alive: true,
        pos: new THREE.Vector3(0, 0, 0), tgt: new THREE.Vector3(0, 0, 0), grp: grp, hpBar: hb,
        yaw: 0, pitch: 0, kills: 0, deaths: 0, lastShotAt: -99, walkPhase: Math.random() * 6,
        target: null, respawnT: 0, deathT: 0, seen: false,
        burnT: 0, burnDps: 0, burnSrc: null, burnAcc: 0, slowT: 0, slowF: 0, freezeT: 0, stunT: 0, tintOn: false,
        elIdx: p.el || 0, powerT: 9
      };
      grp.visible = false;
      return ent;
    }
    function syncAvatars() {
      var keep = {};
      NET.roster.forEach(function (p) {
        if (p.id === NET.myId) return;
        keep[p.id] = true;
        if (!NET.avatars[p.id]) NET.avatars[p.id] = makeAvatar(p);
        else NET.avatars[p.id].name = p.name;
      });
      Object.keys(NET.avatars).forEach(function (id) {
        if (!keep[id]) { scene.remove(NET.avatars[id].grp); delete NET.avatars[id]; }
      });
      window.netEnts = Object.keys(NET.avatars).map(function (id) { return NET.avatars[id]; });
      if (NET.matchActive) entities = [player].concat(window.netEnts);
    }
    function renderLobby() {
      var box = $('pvpLobby'), list = $('pvpLobbyList');
      if (!NET.on) { box.style.display = 'none'; $('pvpCodeBox').style.display = 'none'; return; }
      box.style.display = 'block';
      list.innerHTML = '';
      NET.roster.forEach(function (p) {
        var li = document.createElement('li');
        var nm = document.createElement('span'); nm.textContent = p.name + (p.id === NET.myId ? ' (você)' : '');
        li.appendChild(nm);
        if (p.host) { var h = document.createElement('span'); h.className = 'host'; h.textContent = 'ANFITRIÃO'; li.appendChild(h); }
        list.appendChild(li);
      });
      $('btnPvpStart').style.display = NET.isHost ? 'block' : 'none';
      $('pvpCodeBox').style.display = NET.code ? 'block' : 'none';
      if (NET.code) $('pvpCodeText').textContent = NET.code;
    }

    /* ---------- entrar / sair da partida ---------- */
    function netActivate() {
      NET.matchActive = true;
      bots.forEach(function (b) { b.alive = false; b.grp.visible = false; b.respawnT = 99999; });
      entities = [player].concat(window.netEnts);
    }
    function netToMenu() {
      state = 'menu';
      if (document.pointerLockElement) document.exitPointerLock();
      $('pauseScreen').classList.add('hidden');
      $('endScreen').classList.add('hidden');
      $('deathScreen').classList.add('hidden');
      hudEl.classList.remove('on'); $('touchUI').classList.remove('on'); $('btnPause').classList.remove('on');
      $('startScreen').classList.remove('hidden');
    }
    function netLeave(silent) {
      if (NET.stateTimer) { clearInterval(NET.stateTimer); NET.stateTimer = null; }
      if (NET.on && NET.isHost) netBroadcast({ t: 'bye', from: NET.myId });
      if (NET.peer) { try { NET.peer.destroy(); } catch (e) {} }
      NET.on = false; NET.isHost = false; NET.matchActive = false; NET.matchStarting = false;
      NET.peer = null; NET.hostConn = null; NET.conns = {}; NET.roster = []; NET.code = ''; NET.myId = '';
      Object.keys(NET.avatars).forEach(function (id) { scene.remove(NET.avatars[id].grp); });
      NET.avatars = {}; window.netEnts = [];
      entities = [player].concat(bots);
      bots.forEach(function (b) { b.respawnT = 0; });
      player.name = 'Você';
      renderLobby();
      if (!silent) pvpStatus('Fora de sala. Crie uma sala ou entre com um código.');
      if (state === 'playing' || state === 'paused' || state === 'ended') netToMenu();
    }
    function netStartSync() {
      if (NET.stateTimer) clearInterval(NET.stateTimer);
      NET.stateTimer = setInterval(function () {
        if (!NET.on || state !== 'playing') return;
        netBroadcast({ t: 'state', from: NET.myId, x: +player.pos.x.toFixed(2), y: +player.pos.y.toFixed(2), z: +player.pos.z.toFixed(2),
          yaw: +player.yaw.toFixed(3), pitch: +player.pitch.toFixed(3), hp: Math.max(0, Math.ceil(player.hp)), alive: player.alive, w: curWeapon });
      }, 90);
    }
    function beginPvpMatch(mapId) {
      if (mapId && typeof MAP_INFO !== 'undefined' && MAP_INFO[mapId] && currentMap !== mapId) setMap(mapId);
      NET.matchStarting = true;
      netActivate();
      startMatch();
      setTimeout(function () { NET.matchStarting = false; }, 600);
    }

    /* ---------- mensagens da partida ---------- */
    function handleMsg(msg) {
      if (!msg || !msg.t) return;
      if (msg.t === 'roster') { NET.roster = msg.players || []; syncAvatars(); renderLobby(); return; }
      if (msg.t === 'welcome') { NET.roster = msg.players || []; syncAvatars(); renderLobby(); pvpStatus('Você entrou na sala ' + NET.code + '. Aguarde o anfitrião iniciar a partida.'); return; }
      if (msg.t === 'bye') { pvpStatus('O anfitrião encerrou a sala.'); netLeave(true); pvpStatus('O anfitrião encerrou a sala. Crie uma nova ou entre em outra.'); return; }
      if (msg.t === 'start') { if (!NET.isHost) { pvpStatus('A partida começou!'); beginPvpMatch(msg.map); } return; }
      var a = msg.from ? avatarById(msg.from) : null;
      if (msg.t === 'state') {
        if (!a) return;
        a.tgt.set(msg.x, msg.y, msg.z);
        if (!a.seen) { a.seen = true; a.pos.copy(a.tgt); a.grp.visible = true; }
        a.yaw = msg.yaw; a.pitch = msg.pitch;
        if (a.alive && !msg.alive) { a.deathT = 0; }
        a.alive = !!msg.alive;
        a.hp = msg.hp; drawHpBar(a.hpBar, Math.max(0, msg.hp) / a.maxHp);
        return;
      }
      if (msg.t === 'shot') {
        if (!a || !a.alive || state !== 'playing') return;
        a.lastShotAt = matchClock;
        var o = new THREE.Vector3(a.pos.x, a.pos.y + 1.5, a.pos.z);
        var cp = Math.cos(a.pitch || 0);
        var dir = new THREE.Vector3(-Math.sin(a.yaw) * cp, Math.sin(a.pitch || 0), -Math.cos(a.yaw) * cp);
        var wallT = rayColliders(o.x, o.y, o.z, dir.x, dir.y, dir.z, 120);
        var end = o.clone().addScaledVector(dir, Math.min(wallT, 120));
        var st = o.clone().addScaledVector(dir, 0.8); st.y -= 0.15;
        spawnTracer(st, end, false);
        var dd = o.distanceTo(player.pos);
        if (dd < 60) sfxShot(Math.max(0.06, 0.38 - dd * 0.005));
        return;
      }
      if (msg.t === 'hit') {
        if (state !== 'playing' || !player.alive) return;
        var before = player.hp + player.shieldHp;
        NET.applying = true;
        damageEntity(player, msg.dmg, a || null, !!msg.head, null);
        NET.applying = false;
        var dealt = Math.max(0, Math.round(before - (player.hp + player.shieldHp)));
        netSendTo(msg.from, { t: 'hitack', from: NET.myId, dealt: dealt, killed: !player.alive, head: !!msg.head });
        return;
      }
      if (msg.t === 'hitack') {
        if (msg.dealt > 0) addEnergy(msg.dealt * 0.12);
        if (msg.killed) {
          sfxKill(); addEnergy(22);
          addCredits(msg.head ? 170 : 120, msg.head ? 'HEADSHOT' : 'ABATE');
          hitEl.classList.add('kill'); hitT = 0.25;
          centerMsg(msg.head ? 'HEADSHOT!' : 'ABATE CONFIRMADO', 1.1);
        }
        return;
      }
      if (msg.t === 'kill') {
        var k = entById(msg.killer), v = entById(msg.victim);
        if (k && v) {
          k.kills++; v.deaths++;
          killFeed(k.name, v.name, !!msg.head);
          if (state === 'playing' && k.kills >= WIN_KILLS) endMatch(k);
          if (state === 'playing') updateHUD();
        }
        return;
      }
    }

    /* ---------- costuras com o motor do jogo ---------- */
    var _damageEntity = damageEntity;
    damageEntity = function (victim, dmg, attacker, headshot, hitPoint) {
      if (NET.matchActive && victim && victim.isRemote && !NET.applying) {
        // O dono do avatar é quem aplica o dano (vida/escudo dele mandam).
        netSendTo(victim.netId, { t: 'hit', from: NET.myId, dmg: Math.max(1, Math.round(dmg)), head: !!headshot });
        return;
      }
      _damageEntity(victim, dmg, attacker, headshot, hitPoint);
    };
    var _killEntity = killEntity;
    killEntity = function (victim, attacker, headshot) {
      _killEntity(victim, attacker, headshot);
      if (NET.matchActive && victim && victim.isPlayer) {
        netBroadcast({ t: 'kill', from: NET.myId, killer: attacker && attacker.isRemote ? attacker.netId : null, victim: NET.myId, head: !!headshot });
      }
    };
    var _updateBot = updateBot;
    updateBot = function (bot, dt) { if (NET.matchActive) return; _updateBot(bot, dt); };
    var _resetMatch = resetMatch;
    resetMatch = function () {
      _resetMatch();
      if (NET.matchActive) bots.forEach(function (b) { b.alive = false; b.grp.visible = false; b.respawnT = 99999; });
    };
    var _playerShoot = playerShoot;
    playerShoot = function (now) {
      var before = player.ammo;
      _playerShoot(now);
      if (NET.matchActive && player.ammo < before) netBroadcast({ t: 'shot', from: NET.myId, w: curWeapon });
    };
    // Botões de início: na sala P2P, só o anfitrião começa (e avisa todo mundo).
    var START_IDS = { btnStart: 1, btnStart2: 1, btnStart3: 1, btnStart4: 1, btnStart5: 1, btnStart6: 1, btnAgain: 1, btnRestart: 1 };
    document.addEventListener('click', function (e) {
      if (!NET.on || NET.matchStarting) return;
      var id = e.target && e.target.id;
      if (!id || !START_IDS[id]) return;
      if (NET.isHost) {
        NET.matchStarting = true;
        netBroadcast({ t: 'start', map: currentMap });
        netActivate();
        setTimeout(function () { NET.matchStarting = false; }, 600);
      } else {
        e.preventDefault(); e.stopPropagation();
        pvpStatus('Você está numa sala P2P: só o anfitrião pode iniciar a partida.');
        if (state === 'playing' || state === 'ended') centerMsg('AGUARDE O ANFITRIÃO INICIAR', 1.4);
      }
    }, true);

    /* ---------- animação dos avatares ---------- */
    (function animAvatars() {
      requestAnimationFrame(animAvatars);
      if (!NET.on) return;
      var f = 0.35;
      window.netEnts.forEach(function (a) {
        if (!a.seen) return;
        var dx = a.tgt.x - a.pos.x, dy = a.tgt.y - a.pos.y, dz = a.tgt.z - a.pos.z;
        a.pos.x += dx * f; a.pos.y += dy * f; a.pos.z += dz * f;
        a.grp.position.copy(a.pos);
        a.grp.rotation.y = a.yaw + Math.PI;
        var sp = Math.sqrt(dx * dx + dz * dz);
        if (a.alive) {
          a.grp.rotation.x *= 0.8;
          a.grp.visible = true;
          a.walkPhase += Math.min(0.5, sp) * 1.6;
          if (a.grp.userData.legL) {
            a.grp.userData.legL.rotation.x = Math.sin(a.walkPhase) * (sp > 0.05 ? 0.55 : 0);
            a.grp.userData.legR.rotation.x = -Math.sin(a.walkPhase) * (sp > 0.05 ? 0.55 : 0);
          }
        } else {
          a.grp.rotation.x = Math.max(-Math.PI / 2, a.grp.rotation.x - 0.12);
          a.deathT += 1;
          if (a.deathT > 110) a.grp.visible = false;
        }
      });
    })();

    /* ---------- criar / entrar ---------- */
    function peerFail(err) {
      var type = err && err.type ? err.type : '';
      if (type === 'unavailable-id') { pvpStatus('Esse código já está em uso. Tentando outro…'); setTimeout(createRoom, 400); return; }
      if (type === 'peer-unavailable') { pvpStatus('Sala não encontrada. Confira o código e se o anfitrião já criou a sala.'); netLeave(true); pvpStatus('Sala não encontrada. Confira o código e se o anfitrião já criou a sala.'); return; }
      pvpStatus('A conexão P2P falhou (' + (type || 'erro de rede') + '). Verifique sua internet e tente de novo.');
    }
    // A biblioteca PeerJS só é baixada quando o jogador entra no modo online,
    // para nunca atrasar a abertura da página.
    var peerLoading = false, peerWaiters = [];
    function ensurePeer(cb) {
      if (typeof Peer !== 'undefined') { cb(); return; }
      peerWaiters.push(cb);
      if (peerLoading) return;
      peerLoading = true;
      pvpStatus('Carregando a rede P2P…');
      var sc = document.createElement('script');
      sc.src = 'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js';
      sc.onload = function () { var ws = peerWaiters; peerWaiters = []; ws.forEach(function (f) { f(); }); };
      sc.onerror = function () { peerLoading = false; peerWaiters = []; pvpStatus('Não foi possível carregar a rede P2P. Verifique sua internet e tente de novo.'); };
      document.head.appendChild(sc);
    }
    function createRoom() { ensurePeer(createRoomNow); }
    function createRoomNow() {
      netLeave(true);
      NET.code = genCode();
      NET.isHost = true;
      var peer = new Peer(PVP_PREFIX + NET.code);
      NET.peer = peer;
      peer.on('open', function (id) {
        NET.myId = id; NET.on = true;
        player.name = pvpName();
        NET.roster = [{ id: id, name: player.name, skin: selSkin, el: selElement, host: true }];
        pvpStatus('Sala criada! Passe o código ' + NET.code + ' para os amigos e aperte INICIAR PARTIDA quando todos entrarem.');
        renderLobby(); netStartSync();
      });
      peer.on('connection', function (conn) {
        conn.on('data', function (msg) {
          if (msg && msg.t === 'hello') {
            NET.conns[msg.id] = conn;
            NET.roster = NET.roster.filter(function (p) { return p.id !== msg.id; });
            NET.roster.push({ id: msg.id, name: msg.name || 'Jogador', skin: msg.skin || 0, el: msg.el || 0, host: false });
            syncAvatars(); renderLobby();
            try { conn.send({ t: 'welcome', players: NET.roster }); } catch (e) {}
            netBroadcast({ t: 'roster', players: NET.roster });
            if (NET.matchActive) { try { conn.send({ t: 'start', map: currentMap }); } catch (e) {} }
            return;
          }
          hostRelay(msg, conn.peer === (msg && msg.from) ? msg.from : (msg ? msg.from : conn.peer));
        });
        conn.on('close', function () {
          var goneId = null;
          Object.keys(NET.conns).forEach(function (pid) { if (NET.conns[pid] === conn) goneId = pid; });
          if (goneId) {
            delete NET.conns[goneId];
            NET.roster = NET.roster.filter(function (p) { return p.id !== goneId; });
            syncAvatars(); renderLobby();
            netBroadcast({ t: 'roster', players: NET.roster });
          }
        });
      });
      peer.on('error', peerFail);
    }
    function joinRoom() { ensurePeer(joinRoomNow); }
    function joinRoomNow() {
      var code = ($('pvpCodeInput').value || '').trim().toUpperCase();
      if (code.length !== 4) { pvpStatus('Digite o código de 4 letras da sala.'); return; }
      netLeave(true);
      NET.code = code; NET.isHost = false;
      var peer = new Peer();
      NET.peer = peer;
      pvpStatus('Procurando a sala ' + code + '…');
      var opened = false;
      peer.on('open', function (id) {
        NET.myId = id;
        var conn = peer.connect(PVP_PREFIX + code, { reliable: true });
        NET.hostConn = conn;
        conn.on('open', function () {
          opened = true; NET.on = true;
          player.name = pvpName();
          try { conn.send({ t: 'hello', id: NET.myId, name: player.name, skin: selSkin, el: selElement }); } catch (e) {}
          pvpStatus('Conectado à sala ' + code + '! Aguarde o anfitrião iniciar a partida.');
          renderLobby(); netStartSync();
        });
        conn.on('data', function (msg) { handleMsg(msg); });
        conn.on('close', function () { if (NET.on) { pvpStatus('O anfitrião saiu e a sala fechou.'); netLeave(true); pvpStatus('O anfitrião saiu e a sala fechou. Crie uma nova ou entre em outra.'); } });
        setTimeout(function () { if (!opened && NET.peer === peer) { pvpStatus('Sala não encontrada. Confira o código e se o anfitrião já criou a sala.'); netLeave(true); pvpStatus('Sala não encontrada. Confira o código e se o anfitrião já criou a sala.'); } }, 9000);
      });
      peer.on('error', peerFail);
    }
    $('btnPvpCreate').addEventListener('click', function () { audioInit(); createRoom(); });
    $('btnPvpJoin').addEventListener('click', function () { audioInit(); joinRoom(); });
    $('btnPvpLeave').addEventListener('click', function () { netLeave(false); });
    $('btnPvpStart').addEventListener('click', function () {
      if (!NET.on || !NET.isHost || NET.matchStarting) return;
      NET.matchStarting = true;
      netBroadcast({ t: 'start', map: currentMap });
      beginPvpMatch(currentMap);
    });
    $('pvpCodeInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') { audioInit(); joinRoom(); } });
