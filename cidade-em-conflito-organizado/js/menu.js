'use strict';
/* Menu inicial novo: botões grandes (Jogar / VR / Online), cartões de
   resumo da partida e controles recolhidos em "Como jogar".
   Monta tudo via DOM para não mexer nos ids que o jogo já usa. */
(function () {
  function $(id) { return document.getElementById(id); }
  var pane = $('paneHome');
  if (!pane || $('btnHeroPlay')) return;

  var tag = document.querySelector('#startScreen .tagline');
  if (tag) {
    tag.classList.add('heroTag');
    tag.innerHTML = 'Mata-mata em mundo aberto, com poderes elementais e modo VR. ' +
      'Seja o primeiro a fazer <b>20 abates</b> em <b>5 minutos</b>.';
  }

  var hero = document.createElement('div');
  hero.className = 'heroActions';
  hero.innerHTML =
    '<button type="button" class="heroBtn heroPlay" id="btnHeroPlay">▶<span>JOGAR AGORA<small>partida solo contra bots</small></span></button>' +
    '<button type="button" class="heroBtn heroVR" id="btnHeroVR">🥽<span>MODO VR<small>VR One Plus + giroscópio</small></span></button>' +
    '<button type="button" class="heroBtn heroOnline" id="btnHeroOnline">🌐<span>ONLINE P2P<small>sala por código com amigos</small></span></button>';
  pane.insertBefore(hero, pane.firstChild);

  var summary = document.createElement('div');
  summary.className = 'matchSummary';
  summary.setAttribute('aria-label', 'Resumo da partida');
  summary.innerHTML =
    '<div class="sumCard"><small>MAPA</small><b id="sumMap">Cidade</b></div>' +
    '<div class="sumCard"><small>ELEMENTO</small><b id="sumElement">Fogo</b></div>' +
    '<div class="sumCard"><small>SKIN</small><b id="sumSkin">Operador</b></div>' +
    '<div class="sumCard"><small>META</small><b>20 abates · 5 min</b></div>';
  pane.insertBefore(summary, hero.nextSibling);

  // Lista longa de controles vira seção expansível "Como jogar".
  var controls = pane.querySelector('.controls');
  if (controls && !controls.closest('details')) {
    var details = document.createElement('details');
    details.className = 'howto';
    var sum = document.createElement('summary');
    sum.textContent = '🎮 COMO JOGAR — controles e dicas';
    details.appendChild(sum);
    controls.parentNode.insertBefore(details, controls);
    details.appendChild(controls);
  }

  function syncSummary() {
    var sel = document.querySelector('.mapCard.sel');
    if (sel && $('sumMap')) {
      var name = sel.querySelector('.mapName');
      if (name) $('sumMap').textContent = name.textContent;
    }
    if ($('homeElName') && $('sumElement')) {
      $('sumElement').textContent = $('homeElName').textContent;
      $('sumElement').style.color = $('homeElName').style.color || '';
    }
    if ($('charSkinName') && $('sumSkin')) $('sumSkin').textContent = $('charSkinName').textContent;
  }
  $('btnHeroPlay').addEventListener('click', function () { $('btnStart').click(); });
  $('btnHeroVR').addEventListener('click', function () { $('btnVR').click(); });
  $('btnHeroOnline').addEventListener('click', function () {
    var tab = document.querySelector('.tabBtn[data-tab="paneOnline"]');
    if (tab) tab.click();
  });
  document.addEventListener('click', function () { setTimeout(syncSummary, 60); });
  setInterval(syncSummary, 1200);
  syncSummary();
})();
