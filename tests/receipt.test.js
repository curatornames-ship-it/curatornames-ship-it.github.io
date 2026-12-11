const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../js/receipt.js');

const GOOD = 't=20261210T1405&s=1250.50&fn=9960440300000000&i=12345&fp=1234567890&n=1';

test('разбирает типовой QR чека', () => {
  const r = R.parseReceiptQr(GOOD);
  assert.equal(r.ok, true);
  assert.equal(r.amountKop, 125050);
  assert.equal(r.time, '2026-12-10T14:05');
  assert.equal(r.fn, '9960440300000000');
  assert.equal(r.fd, '12345');
  assert.equal(r.fp, '1234567890');
});

test('сумма: целые, одна цифра после точки, запятая', () => {
  const mk = (s) => `t=20261210T1405&s=${s}&fn=9960440300000000&i=1&fp=2&n=1`;
  assert.equal(R.parseReceiptQr(mk('450')).amountKop, 45000);
  assert.equal(R.parseReceiptQr(mk('450.5')).amountKop, 45050);
  assert.equal(R.parseReceiptQr(mk('450,07')).amountKop, 45007);
  assert.equal(R.parseReceiptQr(mk('0.99')).amountKop, 99);
});

test('время с секундами и URL-кодированием', () => {
  const r = R.parseReceiptQr('t=20261210T140530&s=100.00&fn=9960440300000000&i=1&fp=2');
  assert.equal(r.ok, true);
  const r2 = R.parseReceiptQr('https://example.org/c?t=2026-12-10T14%3A05&s=100.00&fn=9960440300000000&i=1&fp=2&n=1');
  assert.equal(r2.ok, true);
  assert.equal(r2.time, '2026-12-10T14:05');
});

test('отклоняет мусор и неполные данные', () => {
  for (const bad of ['', 'hello', 'https://example.org', 't=20261210T1405&s=100', null, undefined]) {
    assert.equal(R.parseReceiptQr(bad).ok, false);
  }
  assert.equal(R.parseReceiptQr('t=20261210T1405&s=abc&fn=9960440300000000&i=1&fp=2').error, 'bad_receipt');
  assert.equal(R.parseReceiptQr('t=20261310T1405&s=10&fn=9960440300000000&i=1&fp=2').error, 'bad_receipt');
  assert.equal(R.parseReceiptQr('t=20261210T2561&s=10&fn=9960440300000000&i=1&fp=2').error, 'bad_receipt');
  assert.equal(R.parseReceiptQr('t=20261210T1405&s=10&fn=123&i=1&fp=2').error, 'bad_receipt');
  assert.equal(R.parseReceiptQr('t=20261210T1405&s=0&fn=9960440300000000&i=1&fp=2').error, 'bad_receipt');
});

test('возврат и слишком большая сумма', () => {
  assert.equal(R.parseReceiptQr(GOOD.replace('n=1', 'n=2')).error, 'not_a_sale');
  assert.equal(R.parseReceiptQr(GOOD.replace('1250.50', '90000.00')).error, 'too_big');
});

test('свежесть чека считается по времени магазина (UTC+3)', () => {
  const parsed = R.parseReceiptQr(GOOD); // 10.12.2026 14:05 по Москве = 11:05 UTC
  const at = (h, m) => Date.UTC(2026, 11, 10, h, m);
  assert.equal(R.checkAge(parsed, at(11, 30)).ok, true);
  assert.equal(R.checkAge(parsed, at(11 + 23, 0)).ok, true);          // через 23 ч
  assert.equal(R.checkAge(parsed, at(11 + 25, 0)).error, 'too_old');  // через 25 ч
  assert.equal(R.checkAge(parsed, at(10, 0)).error, 'from_future');   // за час до покупки
});

test('телефоны', () => {
  assert.equal(R.normalizePhone('8 (900) 123-45-67'), '+79001234567');
  assert.equal(R.normalizePhone('+7 900 123 45 67'), '+79001234567');
  assert.equal(R.normalizePhone('9001234567'), '+79001234567');
  assert.equal(R.normalizePhone('12345'), null);
  assert.equal(R.normalizePhone('+1 202 555 0100'), null);
  assert.equal(R.maskPhone('+79001234567'), '+7 ••• ••• 45-67');
});
