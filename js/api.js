/*
 * Слой данных. Все методы возвращают Promise с объектом {ok: true, ...} или {ok: false, error: 'код'}.
 * Если Supabase не настроен, работает демо на localStorage с теми же правилами, что в supabase/schema.sql.
 */
(function () {
  'use strict';
  var cfg = window.APP_CONFIG || {};
  var R = window.Receipt;
  var remote = !!(cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY);

  // ------------------------------------------------------------ Supabase

  function rpc(name, args) {
    var headers = { 'Content-Type': 'application/json', apikey: cfg.SUPABASE_ANON_KEY };
    if (/^eyJ/.test(cfg.SUPABASE_ANON_KEY)) headers.Authorization = 'Bearer ' + cfg.SUPABASE_ANON_KEY;
    return fetch(cfg.SUPABASE_URL.replace(/\/$/, '') + '/rest/v1/rpc/' + name, {
      method: 'POST', headers: headers, body: JSON.stringify(args)
    }).then(function (res) {
      if (!res.ok) throw new Error('network');
      return res.json();
    });
  }

  var remoteApi = {
    demo: false,
    register: function (phone, name, pin) { return rpc('register', { p_phone: phone, p_name: name, p_pin: pin }); },
    me: function (phone, pin) { return rpc('my_stats', { p_phone: phone, p_pin: pin }); },
    submitReceipt: function (phone, pin, raw) { return rpc('submit_receipt', { p_phone: phone, p_pin: pin, p_raw: raw }); },
    leaderboard: function () {
      return rpc('leaderboard', { p_limit: 50 }).then(function (rows) { return { ok: true, rows: rows }; });
    }
  };

  // ---------------------------------------------------------------- демо

  var KEY = 'bigcheck_demo_v1';

  function seed() {
    var base = Date.now() - 3600e3;
    var d = {
      players: [
        { phone: '+79000000001', name: 'Анна (демо)', pin: '0000' },
        { phone: '+79000000002', name: 'Игорь (демо)', pin: '0000' },
        { phone: '+79000000003', name: 'Мария (демо)', pin: '0000' }
      ],
      receipts: [
        { phone: '+79000000001', kop: 184000, key: 'seed1', at: base - 5000 },
        { phone: '+79000000002', kop: 96050, key: 'seed2', at: base - 4000 },
        { phone: '+79000000003', kop: 54000, key: 'seed3', at: base - 3000 },
        { phone: '+79000000002', kop: 41000, key: 'seed4', at: base - 2000 }
      ]
    };
    save(d);
    return d;
  }
  function load() {
    try { var d = JSON.parse(localStorage.getItem(KEY)); if (d && d.players) return d; } catch (e) { /* пусто */ }
    return seed();
  }
  function save(d) { try { localStorage.setItem(KEY, JSON.stringify(d)); } catch (e) { /* приватный режим */ } }

  function bests(d) {
    var by = {};
    d.receipts.forEach(function (r) {
      var b = by[r.phone];
      if (!b) by[r.phone] = { phone: r.phone, kop: r.kop, at: r.at, n: 1 };
      else {
        b.n++;
        if (r.kop > b.kop) { b.kop = r.kop; b.at = r.at; }
      }
    });
    return Object.keys(by).map(function (k) { return by[k]; })
      .sort(function (a, b) { return b.kop - a.kop || a.at - b.at; });
  }
  function nameOf(d, phone) {
    for (var i = 0; i < d.players.length; i++) if (d.players[i].phone === phone) return d.players[i].name;
    return '';
  }
  function auth(d, phone, pin) {
    for (var i = 0; i < d.players.length; i++) {
      if (d.players[i].phone === phone) return d.players[i].pin === pin ? d.players[i] : null;
    }
    return null;
  }
  function rankOf(d, phone) {
    var list = bests(d);
    for (var i = 0; i < list.length; i++) if (list[i].phone === phone) return i + 1;
    return null;
  }
  function done(v) { return Promise.resolve(v); }

  var demoApi = {
    demo: true,
    register: function (phone, name, pin) {
      var d = load();
      name = String(name || '').trim();
      if (!/^\+7\d{10}$/.test(phone || '')) return done({ ok: false, error: 'bad_phone' });
      if (!/^\d{4}$/.test(pin || '')) return done({ ok: false, error: 'bad_pin' });
      if (name.length < 2 || name.length > 30) return done({ ok: false, error: 'bad_name' });
      if (nameOf(d, phone)) return done({ ok: false, error: 'phone_taken' });
      d.players.push({ phone: phone, name: name, pin: pin });
      save(d);
      return done({ ok: true, name: name });
    },
    me: function (phone, pin) {
      var d = load();
      var p = auth(d, phone, pin);
      if (!p) return done({ ok: false, error: 'bad_credentials' });
      var mine = d.receipts.filter(function (r) { return r.phone === phone; });
      var best = mine.reduce(function (m, r) { return Math.max(m, r.kop); }, 0);
      return done({
        ok: true, name: p.name,
        best_kop: best || null,
        receipts_count: mine.length,
        rank: best ? rankOf(d, phone) : null,
        total_players: bests(d).length,
        recent: mine.slice().sort(function (a, b) { return b.at - a.at; }).slice(0, 10)
          .map(function (r) { return { amount_kop: r.kop, receipt_time: r.time || new Date(r.at).toISOString() }; })
      });
    },
    submitReceipt: function (phone, pin, raw) {
      var d = load();
      if (!auth(d, phone, pin)) return done({ ok: false, error: 'bad_credentials' });
      var p = R.parseReceiptQr(raw);
      if (!p.ok) return done(p);
      var age = R.checkAge(p);
      if (!age.ok) return done(age);
      var key = p.fn + '|' + p.fd + '|' + p.fp;
      if (d.receipts.some(function (r) { return r.key === key; })) return done({ ok: false, error: 'duplicate' });
      var prev = d.receipts.filter(function (r) { return r.phone === phone; })
        .reduce(function (m, r) { return Math.max(m, r.kop); }, 0);
      d.receipts.push({ phone: phone, kop: p.amountKop, key: key, at: Date.now(), time: p.time });
      save(d);
      var mine = d.receipts.filter(function (r) { return r.phone === phone; });
      return done({
        ok: true, amount_kop: p.amountKop,
        best_kop: mine.reduce(function (m, r) { return Math.max(m, r.kop); }, 0),
        rank: rankOf(d, phone), is_record: p.amountKop > prev
      });
    },
    leaderboard: function () {
      var d = load();
      return done({
        ok: true,
        rows: bests(d).slice(0, 50).map(function (b, i) {
          return { rank: i + 1, name: nameOf(d, b.phone), phone_tail: b.phone.slice(-4), amount_kop: b.kop, receipts_count: b.n };
        })
      });
    }
  };

  window.BigCheckApi = remote ? remoteApi : demoApi;
})();
