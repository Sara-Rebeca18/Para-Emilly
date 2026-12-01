/*
 * Ligação entre a galáxia e a carta: abrir pelo núcleo, ler, fechar e voltar
 * exatamente à região que a pessoa estava explorando.
 */
(function () {
  'use strict';

  var letter = document.getElementById('letter');
  var scroller = document.getElementById('letterScroll');
  var closeBtn = document.getElementById('closeBtn');
  var openBtn = document.getElementById('openBtn');
  var signature = document.querySelector('.assinatura');
  var isOpen = false;
  var openedAt = 0;

  function openLetter() {
    if (isOpen) return;
    isOpen = true;
    openedAt = Date.now();
    document.body.classList.add('is-reading');
    window.Galaxy.setReading(true);
    letter.classList.add('is-open');
    letter.setAttribute('aria-hidden', 'false');
    try { history.pushState({ letter: true }, ''); } catch (e) { /* ignorado */ }
    setTimeout(function () {
      if (isOpen) scroller.focus({ preventScroll: true });
    }, 600);
  }

  function doClose() {
    if (!isOpen) return;
    isOpen = false;
    document.body.classList.remove('is-reading');
    window.Galaxy.setReading(false);
    letter.classList.remove('is-open');
    letter.setAttribute('aria-hidden', 'true');
    openBtn.focus({ preventScroll: true });
  }

  function requestClose() {
    if (!isOpen || Date.now() - openedAt < 500) return;
    if (history.state && history.state.letter) history.back();   // popstate fecha
    else doClose();
  }

  window.addEventListener('popstate', function () { if (isOpen) doClose(); });
  closeBtn.addEventListener('click', requestClose);
  openBtn.addEventListener('click', openLetter);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') requestClose(); });
  // toque na área fora da folha (telas largas) também fecha
  letter.addEventListener('click', function (e) { if (e.target === letter) requestClose(); });

  // assinatura aparece com delicadeza quando chega à vista
  if (signature) {
    if ('IntersectionObserver' in window) {
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          if (en.isIntersecting) { signature.classList.add('is-visible'); io.disconnect(); }
        });
      }, { root: scroller, threshold: 0.6 });
      io.observe(signature);
    } else {
      signature.classList.add('is-visible');
    }
  }

  window.Galaxy.init({
    canvas: document.getElementById('galaxy'),
    coreLabel: document.getElementById('coreLabel'),
    resetBtn: document.getElementById('resetBtn'),
    hud: document.getElementById('hud'),
    onCoreTap: openLetter
  });
})();
