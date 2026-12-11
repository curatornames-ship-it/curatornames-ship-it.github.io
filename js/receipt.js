/*
 * Разбор QR-кода фискального чека (формат ФНС России).
 * Строка QR выглядит так:
 *   t=20261210T1405&s=1250.50&fn=9960440300000000&i=12345&fp=1234567890&n=1
 *   t  — дата и время покупки (по времени магазина)
 *   s  — сумма чека в рублях
 *   fn — номер фискального накопителя (16 цифр)
 *   i  — номер фискального документа
 *   fp — фискальный признак документа
 *   n  — тип операции (1 — приход, 2 — возврат прихода)
 * Пара fn + i + fp уникальна для каждого чека, по ней отсекаем повторы.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Receipt = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var MAX_KOP = 5000000;            // 50 000 ₽ — всё, что больше, считаем ошибкой
  var MAX_AGE_MS = 24 * 3600e3;     // чек должен быть свежим
  var SHOP_UTC_OFFSET_H = 3;        // кофейня работает по московскому времени

  function fail(error) { return { ok: false, error: error }; }

  function safeDecode(s) {
    try { return decodeURIComponent(s); } catch (e) { return s; }
  }

  function pairs(text) {
    var q = String(text == null ? '' : text).trim();
    var hash = q.indexOf('#');
    if (hash !== -1) q = q.slice(0, hash);
    var qm = q.indexOf('?');
    if (qm !== -1) q = q.slice(qm + 1);
    var out = {};
    q.split('&').forEach(function (part) {
      var eq = part.indexOf('=');
      if (eq > 0) out[part.slice(0, eq).trim().toLowerCase()] = safeDecode(part.slice(eq + 1).trim());
    });
    return out;
  }

  function parseReceiptQr(text) {
    var p = pairs(text);
    if (!p.t || !p.s || !p.fn || !p.i || !p.fp) return fail('bad_receipt');

    if (!/^\d{16}$/.test(p.fn) || !/^\d{1,10}$/.test(p.i) || !/^\d{1,10}$/.test(p.fp)) {
      return fail('bad_receipt');
    }

    var sm = /^(\d{1,7})(?:[.,](\d{1,2}))?$/.exec(p.s);
    if (!sm) return fail('bad_receipt');
    var frac = ((sm[2] || '') + '00').slice(0, 2);
    var kop = parseInt(sm[1], 10) * 100 + parseInt(frac, 10);
    if (kop <= 0) return fail('bad_receipt');
    if (kop > MAX_KOP) return fail('too_big');

    var tm = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?$/.exec(p.t.replace(/[-:]/g, ''));
    if (!tm) return fail('bad_receipt');
    var y = +tm[1], mo = +tm[2], d = +tm[3], h = +tm[4], mi = +tm[5];
    var wall = Date.UTC(y, mo - 1, d, h, mi);
    var chk = new Date(wall);
    if (chk.getUTCFullYear() !== y || chk.getUTCMonth() !== mo - 1 || chk.getUTCDate() !== d ||
        chk.getUTCHours() !== h || chk.getUTCMinutes() !== mi) {
      return fail('bad_receipt');
    }

    if (p.n && p.n !== '1') return fail('not_a_sale');

    function pad(n) { return (n < 10 ? '0' : '') + n; }
    return {
      ok: true,
      amountKop: kop,
      time: y + '-' + pad(mo) + '-' + pad(d) + 'T' + pad(h) + ':' + pad(mi),
      wallMs: wall,
      fn: p.fn,
      fd: p.i,
      fp: p.fp
    };
  }

  // Время на чеке — «настенное» время магазина, поэтому сравниваем со временем магазина.
  function checkAge(parsed, nowMs) {
    var shopNow = (nowMs == null ? Date.now() : nowMs) + SHOP_UTC_OFFSET_H * 3600e3;
    var diff = shopNow - parsed.wallMs;
    if (diff > MAX_AGE_MS) return fail('too_old');
    if (diff < -5 * 60e3) return fail('from_future');
    return { ok: true };
  }

  function formatRub(kop) {
    return new Intl.NumberFormat('ru-RU', {
      style: 'currency', currency: 'RUB', maximumFractionDigits: kop % 100 === 0 ? 0 : 2
    }).format(kop / 100);
  }

  // '8 (900) 123-45-67' → '+79001234567'; всё нераспознанное → null
  function normalizePhone(input) {
    var d = String(input == null ? '' : input).replace(/\D/g, '');
    if (d.length === 11 && (d[0] === '8' || d[0] === '7')) d = '7' + d.slice(1);
    else if (d.length === 10 && d[0] === '9') d = '7' + d;
    return /^7\d{10}$/.test(d) ? '+' + d : null;
  }

  function maskPhone(phone) {
    var last = String(phone).slice(-4);
    return '+7 ••• ••• ' + last.slice(0, 2) + '-' + last.slice(2);
  }

  return {
    parseReceiptQr: parseReceiptQr,
    checkAge: checkAge,
    formatRub: formatRub,
    normalizePhone: normalizePhone,
    maskPhone: maskPhone
  };
});
