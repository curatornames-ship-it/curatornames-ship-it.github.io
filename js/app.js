(function () {
  'use strict';
  var R = window.Receipt;
  var api = window.BigCheckApi;
  var cfg = window.APP_CONFIG || {};
  var $ = function (id) { return document.getElementById(id); };

  var ERRORS = {
    bad_phone: 'Введите российский номер, например +7 900 123-45-67.',
    bad_pin: 'PIN-код — ровно 4 цифры.',
    bad_name: 'Имя должно быть от 2 до 30 символов.',
    phone_taken: 'Этот номер уже зарегистрирован. Перейдите на вкладку «Войти».',
    bad_credentials: 'Неверный номер или PIN-код.',
    locked: 'Слишком много неверных попыток. Подождите 10 минут.',
    bad_receipt: 'Это не QR-код кассового чека. Нужен код с суммой, датой и номерами ФН, ФД, ФП.',
    not_a_sale: 'Возвраты не засчитываются. Нужен чек об оплате.',
    too_big: 'Сумма больше 50 000 ₽. Проверьте, что это чек из кофейни.',
    too_old: 'Чек старше суток. Засчитываются только свежие чеки.',
    from_future: 'Время на чеке ещё не наступило. Проверьте дату.',
    duplicate: 'Этот чек уже был засчитан.',
    network: 'Нет связи с сервером. Проверьте интернет и повторите.'
  };
  function errText(code) { return ERRORS[code] || 'Что-то пошло не так. Повторите попытку.'; }

  // ------------------------------------------------------------ сессия
  var KEY = 'bigcheck_session';
  var session = null;
  function readSession() {
    try { var s = JSON.parse(localStorage.getItem(KEY)); if (s && s.phone && s.pin) return s; } catch (e) { /* нет */ }
    return null;
  }
  function writeSession(s) { try { s ? localStorage.setItem(KEY, JSON.stringify(s)) : localStorage.removeItem(KEY); } catch (e) { /* нет */ } }

  // ------------------------------------------------------------ рейтинг
  function renderBoard(rows) {
    var ol = $('board');
    ol.textContent = '';
    $('boardError').hidden = true;
    $('boardEmpty').hidden = rows.length > 0;
    rows.forEach(function (r) {
      var li = document.createElement('li');
      var mine = session && session.phone.slice(-4) === r.phone_tail && session.name === r.name;
      if (r.rank === 1) li.className = 'first';
      if (mine) li.className += ' mine';

      var pos = document.createElement('span');
      pos.className = 'pos';
      pos.textContent = r.rank + '.';

      var who = document.createElement('span');
      who.className = 'who';
      var b = document.createElement('b');
      b.textContent = r.name;
      var small = document.createElement('small');
      small.textContent = '•••' + r.phone_tail + ' · чеков: ' + r.receipts_count;
      who.appendChild(b);
      who.appendChild(small);

      var sum = document.createElement('span');
      sum.className = 'sum';
      sum.textContent = R.formatRub(r.amount_kop);

      li.appendChild(pos); li.appendChild(who); li.appendChild(sum);
      ol.appendChild(li);
    });
  }
  function loadBoard() {
    return api.leaderboard().then(function (res) { renderBoard(res.rows || []); })
      .catch(function () { $('board').textContent = ''; $('boardEmpty').hidden = true; $('boardError').hidden = false; });
  }

  // ------------------------------------------------------------ вид
  function showResult(kind, html, record) {
    var el = $('result');
    el.hidden = false;
    el.className = 'result ' + kind + (record ? ' record' : '');
    el.textContent = '';
    html.forEach(function (n) { el.appendChild(typeof n === 'string' ? document.createTextNode(n) : n); });
  }
  function strong(text) { var s = document.createElement('strong'); s.textContent = text; return s; }

  function renderStats(st) {
    $('meName').textContent = st.name;
    $('mePhone').textContent = R.maskPhone(session.phone);
    $('stBest').textContent = st.best_kop ? R.formatRub(st.best_kop) : '—';
    $('stRank').textContent = st.rank ? st.rank + ' из ' + st.total_players : '—';
    $('stCount').textContent = st.receipts_count || 0;

    var ul = $('recent');
    ul.textContent = '';
    (st.recent || []).forEach(function (r) {
      var li = document.createElement('li');
      var d = document.createElement('span');
      var t = new Date(r.receipt_time);
      d.textContent = isNaN(t) ? '' : t.toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
      var s = document.createElement('span');
      s.textContent = R.formatRub(r.amount_kop);
      li.appendChild(d); li.appendChild(s);
      ul.appendChild(li);
    });
    $('recentEmpty').hidden = (st.recent || []).length > 0;
  }

  function refreshMe() {
    return api.me(session.phone, session.pin).then(function (st) {
      if (!st.ok) { signOut(); return; }
      session.name = st.name;
      writeSession(session);
      renderStats(st);
    });
  }

  function enter(s) {
    session = s;
    writeSession(s);
    $('guest').hidden = true;
    $('player').hidden = false;
    $('result').hidden = true;
    return refreshMe().then(loadBoard);
  }
  function signOut() {
    stopCamera();
    session = null;
    writeSession(null);
    $('player').hidden = true;
    $('guest').hidden = false;
    loadBoard();
  }

  // ------------------------------------------------------------ формы
  function setMsg(form, text) { form.querySelector('[data-msg]').textContent = text || ''; }
  function busy(form, on) { form.querySelector('button[type=submit]').disabled = on; }

  function selectTab(login) {
    $('tabLogin').setAttribute('aria-selected', login);
    $('tabReg').setAttribute('aria-selected', !login);
    $('formLogin').hidden = !login;
    $('formReg').hidden = login;
  }
  $('tabLogin').addEventListener('click', function () { selectTab(true); });
  $('tabReg').addEventListener('click', function () { selectTab(false); });

  $('formLogin').addEventListener('submit', function (e) {
    e.preventDefault();
    var f = e.target, phone = R.normalizePhone(f.phone.value), pin = f.pin.value.trim();
    if (!phone) return setMsg(f, ERRORS.bad_phone);
    if (!/^\d{4}$/.test(pin)) return setMsg(f, ERRORS.bad_pin);
    setMsg(f, ''); busy(f, true);
    api.me(phone, pin).then(function (st) {
      if (!st.ok) return setMsg(f, errText(st.error));
      f.reset();
      return enter({ phone: phone, pin: pin, name: st.name });
    }).catch(function () { setMsg(f, ERRORS.network); }).then(function () { busy(f, false); });
  });

  $('formReg').addEventListener('submit', function (e) {
    e.preventDefault();
    var f = e.target, phone = R.normalizePhone(f.phone.value), pin = f.pin.value.trim(), name = f.name.value.trim();
    if (name.length < 2) return setMsg(f, ERRORS.bad_name);
    if (!phone) return setMsg(f, ERRORS.bad_phone);
    if (!/^\d{4}$/.test(pin)) return setMsg(f, ERRORS.bad_pin);
    setMsg(f, ''); busy(f, true);
    api.register(phone, name, pin).then(function (res) {
      if (!res.ok) return setMsg(f, errText(res.error));
      f.reset();
      return enter({ phone: phone, pin: pin, name: res.name });
    }).catch(function () { setMsg(f, ERRORS.network); }).then(function () { busy(f, false); });
  });

  $('logout').addEventListener('click', signOut);

  // ------------------------------------------------------------ отправка чека
  var sending = false;
  function sendRaw(raw) {
    if (sending) return Promise.resolve();
    sending = true;
    // Быстрая проверка в браузере, чтобы не гонять заведомо плохие коды на сервер.
    var p = R.parseReceiptQr(raw);
    var pre = p.ok ? R.checkAge(p) : p;
    if (!pre.ok) { sending = false; showResult('err', [errText(pre.error)]); return Promise.resolve(); }

    showResult('ok', ['Проверяем чек на ' + R.formatRub(p.amountKop) + '…']);
    return api.submitReceipt(session.phone, session.pin, raw).then(function (res) {
      if (!res.ok) { showResult('err', [errText(res.error)]); return; }
      var lines = [strong(R.formatRub(res.amount_kop))];
      if (res.is_record) lines.push('Новый личный рекорд. Ваше место: ' + res.rank + '.');
      else lines.push('Чек засчитан. Лучший чек: ' + R.formatRub(res.best_kop) + ', место: ' + res.rank + '.');
      showResult('ok', lines, res.is_record);
      return refreshMe().then(loadBoard);
    }).catch(function () { showResult('err', [ERRORS.network]); })
      .then(function () { sending = false; });
  }

  $('formRaw').addEventListener('submit', function (e) {
    e.preventDefault();
    var v = e.target.raw.value.trim();
    if (v) sendRaw(v).then(function () { e.target.raw.value = ''; });
  });

  // ------------------------------------------------------------ камера
  var stream = null, rafId = 0;
  function stopCamera() {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
    stream = null;
    $('video').srcObject = null;
    $('scanner').hidden = true;
    $('scanBtn').hidden = false;
  }

  function decode(imageData) {
    if (typeof window.jsQR !== 'function') return null;
    var code = window.jsQR(imageData.data, imageData.width, imageData.height, { inversionAttempts: 'attemptBoth' });
    return code && code.data ? code.data : null;
  }

  function startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return showResult('err', ['Камера недоступна в этом браузере. Загрузите фото чека.']);
    }
    navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false })
      .then(function (s) {
        stream = s;
        var v = $('video');
        v.srcObject = s;
        $('scanner').hidden = false;
        $('scanBtn').hidden = true;
        $('result').hidden = true;
        return v.play();
      })
      .then(function () { tick(); })
      .catch(function () {
        stopCamera();
        showResult('err', ['Нет доступа к камере. Разрешите её в настройках браузера или загрузите фото чека.']);
      });
  }

  var canvas = $('grab'), ctx = canvas.getContext('2d', { willReadFrequently: true });
  var lastTry = 0;
  function tick(ts) {
    rafId = requestAnimationFrame(tick);
    var v = $('video');
    if (!v.videoWidth || (ts || 0) - lastTry < 150) return;
    lastTry = ts || 0;
    var scale = Math.min(1, 800 / Math.max(v.videoWidth, v.videoHeight));
    canvas.width = Math.round(v.videoWidth * scale);
    canvas.height = Math.round(v.videoHeight * scale);
    ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
    var raw = decode(ctx.getImageData(0, 0, canvas.width, canvas.height));
    if (raw && R.parseReceiptQr(raw).ok) {
      stopCamera();
      sendRaw(raw);
    }
  }

  $('scanBtn').addEventListener('click', startCamera);
  $('scanStop').addEventListener('click', stopCamera);

  // Фото: пробуем в нескольких размерах, мелкий QR на большом снимке иногда читается лучше после уменьшения.
  $('photo').addEventListener('change', function (e) {
    var file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    var img = new Image();
    var url = URL.createObjectURL(file);
    img.onload = function () {
      var found = null;
      [1600, 1000, 2400, 600].some(function (maxSide) {
        var k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
        canvas.width = Math.round(img.naturalWidth * k);
        canvas.height = Math.round(img.naturalHeight * k);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        found = decode(ctx.getImageData(0, 0, canvas.width, canvas.height));
        return !!found;
      });
      URL.revokeObjectURL(url);
      if (!found) return showResult('err', ['QR-код на фото не найден. Снимите чек ближе, ровно и при хорошем свете.']);
      sendRaw(found);
    };
    img.onerror = function () { URL.revokeObjectURL(url); showResult('err', ['Не удалось открыть изображение.']); };
    img.src = url;
  });

  // ------------------------------------------------------------ старт
  $('shopName').textContent = cfg.SHOP_NAME || '';
  $('demoFlag').hidden = !api.demo;

  session = readSession();
  if (session) {
    $('guest').hidden = true;
    $('player').hidden = false;
    refreshMe().catch(function () { /* офлайн: оставим вид игрока */ }).then(loadBoard);
  } else {
    loadBoard();
  }
})();
