/* Vanna — moteur de planification.
   Partagé tel quel entre l'app (navigateur) et le passage automatique du matin (node run.js).
   Pur : aucune dépendance, aucun accès réseau. Dates locales Europe/Paris « AAAA-MM-JJ », heures « HH:MM ». */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.VannaPlanner = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var VERSION = '1.10.0';

  var DEFAULT_CFG = {
    focusMax: 6,
    version: 1,
    subjects: {
      maths:    { label: 'Maths',          short: 'M', color: '#ec6a58' },
      physique: { label: 'Physique',       short: 'P', color: '#e9a23b' },
      chimie:   { label: 'Chimie',         short: 'C', color: '#8db37a' },
      anglais:  { label: 'Anglais',        short: 'A', color: '#c98bd0' },
      francais: { label: 'Français-philo', short: 'F', color: '#d9a98c' },
      info:     { label: 'Informatique',   short: 'I', color: '#a89c95' },
      tipe:     { label: 'TIPE',           short: 'T', color: '#c9b458' },
      autre:    { label: 'Autre',          short: '·', color: '#9c8f8c' }
    },
    srSubjects: ['maths', 'physique', 'chimie'],
    fillSubjects: ['maths', 'physique', 'chimie'],
    current: { maths: '', physique: '', chimie: '' },
    windows: {
      1: [['17:00', '21:30']], 2: [['17:00', '21:30']], 3: [['17:00', '21:30']],
      4: [['18:30', '21:30']], 5: [['16:15', '21:30']],
      6: [['14:00', '18:00']], 7: [['10:00', '12:00'], ['14:00', '18:00']]
    },
    holidays: [],
    dayOverrides: {},
    sr: { intervals: [0, 1, 2, 4, 8, 16, 32, 64], minutes: [30, 15, 10, 10, 10, 10, 10, 10], capMin: 60 },
    j0DefaultMin: 45,
    timetable: {},
    longPause: { afterMin: 110, min: 25 },
    collePrep: { maths: 60, physique: 60, chimie: 45, anglais: 30, francais: 30, 'default': 45 },
    dsPrep: [90, 60, 45],
    dsDefaultDurMin: 240,
    pauseMin: 10,
    blockMaxMin: 75,
    dm: { defaultEstMin: 240, chunkMin: 30, chunkMax: 90 },
    todo: { defaultEstMin: 20, maxPerDay: 2, chunkMax: 45, minMin: 10 },
    tdFill: { blockMin: 60, maxBlocks: 3 },
    buffers: { beforeMin: 45, afterMin: 15 },
    calendar: { enabled: true, target: '', read: ['primary'], prefix: '◆ ', reminderMin: 0, reminders: true, done: '✓ ',
      // Couleurs Google Agenda (colorId) : ton travail perso prend la couleur de la matière, le lycée est gris, les colles à part.
      colors: { maths: '11', physique: '5', chimie: '10', anglais: '3', francais: '4', info: '2', tipe: '2', autre: '2', lycee: '8', colle: '6' } },
    // Part du temps libre que le plan remplit (le reste est une marge pour l'imprévu). Les urgences (priorité ≥ 90) peuvent l'entamer.
    fill: 0.8,
    // Cahier d'erreurs : exercice à refaire sans aide à J+2, puis 7 et 21 jours après chaque réussite.
    err: { intervals: [2, 7, 21], minutes: 20, capMin: 60 },
    minimal: { srCapMin: 30, j0Min: 15 },
    // Petits créneaux de langues certains soirs (jours 1 = lundi … 7 = dimanche) ; l'activité tourne d'une fois sur l'autre.
    langues: {
      anglais: { minutes: 15, jours: [1, 3, 5], activites: [
        'Vocabulaire : une série de cartes de The Big Picture (le chapitre du moment), à voix haute',
        'Presse : un article court en anglais (BBC News, The Guardian), 5 mots nouveaux notés, puis un résumé oral d’une minute',
        'Grammaire : une règle à revoir (temps, modaux, faux amis) et 5 phrases de thème'] },
      francais: { minutes: 20, jours: [2, 4, 7], activites: [
        'Lecture : avance dans une œuvre du programme (L’Œuvre de Zola, Un lieu à soi de Woolf, Ion ou La République X de Platon), 20 pages',
        'Citations : 5 citations à apprendre, avec leur sens et l’œuvre',
        'Dissertation : un sujet sur les arcanes de la création, problématique et plan en 20 minutes',
        'Fiche : relis la fiche d’une œuvre et note 3 idées pour le thème'] }
    }
  };

  // ---------------------------------------------------------------- dates et heures
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function parseDate(s) { var p = String(s).split('-'); return Date.UTC(+p[0], +p[1] - 1, +p[2]); }
  function fmtDate(ms) { var d = new Date(ms); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); }
  function addDays(s, n) { return fmtDate(parseDate(s) + n * 86400000); }
  function diffDays(a, b) { return Math.round((parseDate(b) - parseDate(a)) / 86400000); }
  function weekday(s) { var w = new Date(parseDate(s)).getUTCDay(); return w === 0 ? 7 : w; }
  function weekStart(s) { return addDays(s, 1 - weekday(s)); }
  var JOURS = ['', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.'];
  var JOURS_LONG = ['', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
  var MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  function fmtDay(s) { var p = String(s).split('-'); return JOURS[weekday(s)] + ' ' + (+p[2]) + ' ' + MOIS[+p[1] - 1]; }
  function relDay(from, to) {
    var d = diffDays(from, to);
    if (d === 0) return "aujourd'hui";
    if (d === 1) return 'demain';
    if (d === -1) return 'hier';
    if (d > 1 && d < 7) return JOURS_LONG[weekday(to)];
    return fmtDay(to);
  }
  function hm(s) { var p = String(s).split(':'); return (+p[0]) * 60 + (+p[1] || 0); }
  function fmtHM(m) { m = Math.max(0, Math.min(24 * 60, Math.round(m))); return pad(Math.floor(m / 60)) + ':' + pad(m % 60); }
  function hText(t) { var p = String(t).split(':'); return (+p[0]) + 'h' + (p[1] && p[1] !== '00' ? p[1] : ''); }
  function cap(s) { s = String(s || ''); return s.charAt(0).toUpperCase() + s.slice(1); }
  function up5(m) { return Math.ceil(m / 5) * 5; }
  function down5(m) { return Math.floor(m / 5) * 5; }
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function fmtDur(m) { m = Math.round(m); if (m < 60) return m + ' min'; var h = Math.floor(m / 60), r = m % 60; return h + ' h' + (r ? ' ' + pad(r) : ''); }
  function dot(s) { s = String(s || '').trim(); return !s || /[.!?…]$/.test(s) ? s : s + '.'; }
  function trunc(s, n) { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

  function easter(y) {
    var a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4,
      f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30,
      i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451),
      month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
    return y + '-' + pad(month) + '-' + pad(day);
  }
  function publicHoliday(s) {
    var md = String(s).slice(5), e = easter(+String(s).slice(0, 4));
    if (['01-01', '05-01', '05-08', '07-14', '08-15', '11-01', '11-11', '12-25'].indexOf(md) >= 0) return true;
    return s === addDays(e, 1) || s === addDays(e, 39) || s === addDays(e, 50);
  }

  var _fmt = null;
  function parisLocal(iso) {
    if (!iso) return '';
    iso = String(iso);
    if (!/([zZ]|[+-]\d\d:?\d\d)$/.test(iso)) return iso.slice(0, 16);
    try {
      _fmt = _fmt || new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
      var parts = {};
      _fmt.formatToParts(new Date(iso)).forEach(function (p) { parts[p.type] = p.value; });
      return parts.year + '-' + parts.month + '-' + parts.day + 'T' + parts.hour + ':' + parts.minute;
    } catch (err) { return iso.slice(0, 16); }
  }
  function parisNow(d) {
    var s = parisLocal((d || new Date()).toISOString());
    return { date: s.slice(0, 10), time: s.slice(11, 16), iso: s };
  }

  // ---------------------------------------------------------------- réglages
  function isObj(x) { return !!x && typeof x === 'object' && !Array.isArray(x); }
  function merge(base, over) {
    if (!isObj(over)) return base;
    var out = {}, k;
    for (k in base) out[k] = base[k];
    for (k in over) if (over[k] !== undefined && over[k] !== null) out[k] = isObj(base[k]) && isObj(over[k]) ? merge(base[k], over[k]) : over[k];
    return out;
  }
  function withDefaults(cfg) { return merge(DEFAULT_CFG, cfg || {}); }

  // ---------------------------------------------------------------- matières
  var SUBJ_RX = [['maths', /math/i], ['physique', /physi/i], ['chimie', /chimi/i], ['anglais', /anglais|english/i],
    ['francais', /fran[cç]ais|philo/i], ['info', /\binfo/i], ['tipe', /tipe/i]];
  function subjectOf(text) {
    for (var i = 0; i < SUBJ_RX.length; i++) if (SUBJ_RX[i][1].test(text || '')) return SUBJ_RX[i][0];
    return 'autre';
  }
  function label(cfg, s) { return (cfg.subjects[s] && cfg.subjects[s].label) || (s ? String(s) : 'Autre'); }
  function low(cfg, s) { var l = label(cfg, s); return s === 'tipe' ? l : l.toLowerCase(); }
  function withDe(cfg, s) {
    if (!s || s === 'autre') return '';
    var l = label(cfg, s), low = s === 'tipe' ? l : l.toLowerCase();
    return (/^[aeiouyéèêàâîïôûh]/i.test(low) ? "d'" : 'de ') + low;
  }

  // ---------------------------------------------------------------- événements d'agenda
  // Google Agenda → { id, title, start:"AAAA-MM-JJTHH:MM", end, allDay, cal, desc, location, transparent }
  function normalizeEvent(raw, cal) {
    var st = raw.start || {}, en = raw.end || {};
    var allDay = !!st.date && !st.dateTime;
    return {
      id: raw.id, cal: cal || '', title: raw.summary || '', desc: raw.description || '', location: raw.location || '',
      allDay: allDay, transparent: raw.transparency === 'transparent' || raw.availability === 'AVAILABILITY_FREE',
      start: allDay ? st.date : parisLocal(st.dateTime), end: allDay ? en.date : parisLocal(en.dateTime)
    };
  }
  function isVannaEvent(e) { return /\[vanna\]/.test(e.desc || ''); }
  // « [vanna] AAAA-MM-JJ <bloc> » dans la description ; un titre qui commence par ✓ veut dire « fait »
  // (coché dans Vanna, dans l'appli Android ou à la main dans l'agenda).
  function vannaMark(e) {
    if (!e) return null;
    var desc = e.desc != null ? e.desc : (e.description || ''), title = e.title != null ? e.title : (e.summary || '');
    var m = /\[vanna\]\s+(\d{4}-\d{2}-\d{2})\s+(\w+)/.exec(desc || '');
    if (!m) return null;
    return { date: m[1], blockId: m[2], done: /^\s*✓/.test(title || ''), id: e.id };
  }
  function isSchoolEvent(e) { return /colloscope/i.test(e.desc || '') || /^\s*(colle|kh[ôo]lle|TD|TP|DS|IE|interro|cours)\b/i.test(e.title || ''); }
  function isColle(e) { return /^\s*(colle|kh[ôo]lle)/i.test(e.title || ''); }
  function colleTeacher(e) { var m = String(e.title || '').split(/\s[–—-]\s/); return m.length > 1 ? m[m.length - 1].trim() : ''; }
  function eventsOn(date, events) {
    return (events || []).filter(function (e) { return !e.allDay && e.start && e.start.slice(0, 10) === date; });
  }

  // ---------------------------------------------------------------- journées
  function dayInfo(date, cfg) {
    var wd = weekday(date), hol = null, i, list = cfg.holidays || [];
    for (i = 0; i < list.length; i++) if (list[i] && list[i].from <= date && date <= list[i].to) { hol = list[i]; break; }
    var over = cfg.dayOverrides && cfg.dayOverrides[date], type, win;
    // « cours » : jour de classe au lycée, même quand Vassil a changé ses horaires du jour (type « special »).
    var cours = !hol && wd <= 5 && !publicHoliday(date);
    if (over) { type = 'special'; win = over.windows || []; }
    else if (hol) { type = 'vacances'; win = hol.windows || cfg.windows[7] || []; }
    else if (wd <= 5 && publicHoliday(date)) { type = 'ferie'; win = cfg.windows[7] || []; }
    else if (wd >= 6) { type = 'weekend'; win = cfg.windows[wd] || []; }
    else { type = 'cours'; win = cfg.windows[wd] || []; }
    return {
      date: date, wd: wd, type: type, cours: cours, label: (over && over.label) || (hol && hol.label) || (type === 'ferie' ? 'Jour férié' : ''),
      windows: (win || []).map(function (w) { return [hm(w[0]), hm(w[1])]; }).filter(function (w) { return w[1] > w[0]; })
    };
  }
  function busyFor(date, events, items, cfg) {
    var out = [];
    eventsOn(date, events).forEach(function (e) {
      if (isVannaEvent(e) || e.transparent) return;
      var s = hm(e.start.slice(11, 16));
      var en = e.end && e.end.slice(0, 10) === date ? hm(e.end.slice(11, 16)) : 24 * 60;
      var school = isSchoolEvent(e);
      out.push([s - (school ? 0 : cfg.buffers.beforeMin), en + (school ? 0 : cfg.buffers.afterMin)]);
    });
    (items || []).forEach(function (it) {
      if (it.status && it.status !== 'open') return;
      if ((it.type === 'ds' || it.type === 'interro' || it.type === 'busy' || it.type === 'event') && it.date === date && it.time) {
        var s = hm(it.time), d = it.durMin || (it.type === 'ds' ? cfg.dsDefaultDurMin : 60);
        out.push([s, s + d]);
      }
    });
    return out;
  }
  // Les morceaux de wins qui restent hors de busy (même courts) ; subtract ne garde que ceux de 15 min ou plus.
  function retirer(wins, busy) {
    var free = wins.map(function (w) { return [w[0], w[1]]; });
    busy.forEach(function (b) {
      var next = [];
      free.forEach(function (f) {
        if (b[1] <= f[0] || b[0] >= f[1]) { next.push(f); return; }
        if (b[0] > f[0]) next.push([f[0], b[0]]);
        if (b[1] < f[1]) next.push([b[1], f[1]]);
      });
      free = next;
    });
    return free;
  }
  function subtract(wins, busy) {
    return retirer(wins, busy).filter(function (f) { return f[1] - f[0] >= 15; }).sort(function (a, b) { return a[0] - b[0]; });
  }
  function freeTime(date, input, cfg) {
    var info = dayInfo(date, cfg), wins = info.windows, busy = busyFor(date, input.events, input.items, cfg);
    // « Je commence » (input.lance, heure de Paris) : Vassil travaille dès ce moment-là. Ce que l'agenda lui donnait
    // à faire à cet instant (un événement de l'agenda Famille…) ne le retient pas, et hors de ses horaires,
    // la journée s'ouvre à cette heure-là.
    if (input.lance && input.lance.slice(0, 10) === date) {
      var l = hm(input.lance.slice(11, 16));
      busy = busy.filter(function (b) { return !(b[0] <= l && l < b[1]); });
      var cours = info.cours ? classesOn(info.wd, cfg).filter(function (c) { return c.end; }).map(function (c) { return [hm(c.start), hm(c.end)]; }) : [];
      wins = ouvrirA(wins, l, cfg, cours);
    }
    var free = subtract(wins, busy);
    if (input.now && input.now.slice(0, 10) === date) {
      var nm = hm(input.now.slice(11, 16)), t = input.arrondi === 'proche' ? Math.round(nm / 5) * 5 : up5(nm);
      free = free.map(function (f) { return [Math.max(f[0], t), f[1]]; }).filter(function (f) { return f[1] - f[0] >= 15; });
    }
    return { info: info, free: free };
  }
  // Horaires du jour ouverts à l'heure t : rien ne change si t est dans un créneau ; sinon le créneau suivant
  // commence à t, et après le dernier, on peut travailler jusqu'à l'heure de fin la plus tardive de la semaine.
  // Les cours de l'emploi du temps qui tombent dans ce trou restent pris (sauf celui en cours à l'heure t).
  function ouvrirA(wins, t, cfg, cours) {
    var t5 = Math.floor(t / 5) * 5, i, fin = null;
    for (i = 0; i < wins.length; i++) if (wins[i][0] <= t && t < wins[i][1]) return wins;
    for (i = 0; i < wins.length; i++) if (wins[i][0] > t) { fin = wins[i][0]; break; }
    if (fin == null) {
      fin = 0;
      for (var d = 1; d <= 7; d++) (cfg.windows[d] || []).forEach(function (w) { var k = hm(w[1]); if (k > fin) fin = k; });
      if (fin - t5 < 15) return wins;
    }
    var trou = retirer([[t5, fin]], (cours || []).filter(function (c) { return !(c[0] <= t && t < c[1]); }));
    return fusionner(wins.concat(trou));
  }
  function fusionner(iv) {
    var out = [];
    iv.slice().sort(function (a, b) { return a[0] - b[0]; }).forEach(function (w) {
      var der = out[out.length - 1];
      if (der && w[0] <= der[1]) der[1] = Math.max(der[1], w[1]); else out.push([w[0], w[1]]);
    });
    return out;
  }
  function classesOn(wd, cfg) {
    var list = (cfg.timetable && (cfg.timetable[wd] || cfg.timetable[String(wd)])) || [];
    return list.filter(function (c) { return c && c.s && c.start; }).slice().sort(function (a, b) { return hm(a.start) - hm(b.start); });
  }
  function prepDay(X, cfg) {
    for (var k = 1; k <= 3; k++) { var d = addDays(X, -k); if (dayInfo(d, cfg).windows.length) return d; }
    return addDays(X, -1);
  }

  // ---------------------------------------------------------------- révisions espacées
  // Séance « en réserve » (cours du début d'année importé) : hors révisions du soir,
  // reprise pendant la préparation d'une colle ou d'un DS, puis suivie normalement.
  function stageMin(l, cfg) { var m = cfg.sr.minutes; if (l.status === 'reserve') return m[1]; return m[Math.min(l.stage || 0, m.length - 1)]; }
  // Étape en mots : 0 = reprise à chaud le soir du cours, puis 1re, 2e… révision.
  function stageLabel(l, cfg) {
    if (l.status === 'reserve') return 'à reprendre';
    var iv = cfg.sr.intervals, k = Math.min(l.stage || 0, iv.length - 1);
    return k ? k + (k === 1 ? 're' : 'e') + ' révision' : 'à chaud';
  }
  function lessonLabel(l) { return (l.chapter || 'Cours') + (l.part ? ' — ' + l.part : ''); }
  function lessonRef(l, cfg) {
    return { id: l.id, subject: l.subject, label: lessonLabel(l), stage: stageLabel(l, cfg), minutes: stageMin(l, cfg), learnedOn: l.learnedOn };
  }
  // Séances des chapitres au programme d'une colle ou d'un DS, les plus fragiles d'abord (raté, fragile, jamais revues, solides).
  function lastResult(l) { var h = l.history || []; return h.length ? h[h.length - 1].r : ''; }
  function focusLessons(lessons, subjects, chapters, D, n, taken) {
    if (!chapters || !chapters.length) return [];
    var rank = { rate: 0, fragile: 1, '': 2, ok: 3 };
    return (lessons || []).filter(function (l) {
      return subjects.indexOf(l.subject) >= 0 && chapters.indexOf(l.chapter) >= 0 && l.lastDone !== D && l.learnedOn !== D && !(taken && taken[l.id]);
    }).sort(function (a, b) {
      var ra = rank[lastResult(a)], rb = rank[lastResult(b)];
      return (ra - rb) || ((a.stage || 0) - (b.stage || 0)) || (a.learnedOn < b.learnedOn ? -1 : 1);
    }).slice(0, n);
  }
  function chapterNote(lessons, subjects, chapters) {
    return chapters.map(function (c) {
      var k = (lessons || []).filter(function (l) { return subjects.indexOf(l.subject) >= 0 && l.chapter === c; }).length;
      return c + (k ? '' : ' (aucune séance notée)');
    }).join(', ');
  }
  function newLesson(subject, chapter, part, date) {
    return { subject: subject, chapter: chapter || '', part: part || '', learnedOn: date, stage: 0, nextDue: date, status: 'active', history: [] };
  }
  // Cours ancien importé : pas de révision du soir tant qu'il n'a pas été repris (stage 3 : « solide » le renvoie à J+4).
  function newReserve(subject, chapter, part, learnedOn) {
    return { subject: subject, chapter: chapter || '', part: part || '', learnedOn: learnedOn || null, stage: 3, nextDue: null, status: 'reserve', history: [] };
  }
  function reviewLesson(l, result, doneDate, cfg) {
    cfg = withDefaults(cfg);
    var iv = cfg.sr.intervals, s = l.stage || 0;
    var hist = (l.history || []).concat([{ d: doneDate, r: result, s: s }]).slice(-20);
    // raté : on repart de J+1 ; fragile : on recule d'un cran ; ok (solide) : on avance.
    if (result === 'rate') return { stage: 1, nextDue: addDays(doneDate, 1), lastDone: doneDate, history: hist, status: 'active' };
    if (result === 'fragile') return { stage: Math.max(1, s - 1), nextDue: addDays(doneDate, 1), lastDone: doneDate, history: hist, status: 'active' };
    var n = s + 1;
    if (n >= iv.length) return { stage: n, nextDue: null, lastDone: doneDate, history: hist, status: 'done' };
    return { stage: n, nextDue: addDays(doneDate, iv[n] - iv[s]), lastDone: doneDate, history: hist, status: 'active' };
  }

  // ---------------------------------------------------------------- cahier d'erreurs
  var ERR_TYPES = { cours: 'cours', methode: 'méthode', calcul: 'calcul', redaction: 'rédaction' };
  function errorLabel(e) { return [e.source, e.exo].filter(Boolean).join(' ') || e.chapter || 'Exercice'; }
  function errorRef(e) { return { id: e.id, subject: e.subject, label: errorLabel(e), fix: e.fix || '', type: e.type || '' }; }
  function newError(f, date, cfg) {
    cfg = withDefaults(cfg);
    return { subject: f.subject || 'autre', chapter: f.chapter || '', source: f.source || '', exo: f.exo || '', type: f.type || '', fix: f.fix || '',
      createdOn: date, stage: 0, nextDue: addDays(date, cfg.err.intervals[0]), status: 'active', history: [] };
  }
  function reviewError(e, ok, doneDate, cfg) {
    cfg = withDefaults(cfg);
    var iv = cfg.err.intervals, s = e.stage || 0, hist = (e.history || []).concat([{ d: doneDate, ok: !!ok, s: s }]).slice(-20);
    if (!ok) return { stage: 0, nextDue: addDays(doneDate, iv[0]), lastDone: doneDate, history: hist, status: 'active' };
    var n = s + 1;
    if (n >= iv.length) return { stage: n, nextDue: null, lastDone: doneDate, history: hist, status: 'done' };
    return { stage: n, nextDue: addDays(doneDate, iv[n]), lastDone: doneDate, history: hist, status: 'active' };
  }

  // ---------------------------------------------------------------- bilan de la semaine
  // Chiffres du bilan (feuille de la page et notification du dimanche) : plans = documents plans/<date>.
  // Une tâche « pas finie » compte à part ; ce qui ne rentrait plus (hors) n'était pas prévu.
  function bilanSemaine(plans, lessons, errors, D0, D) {
    var r = { soirs: 0, nb: 0, faites: 0, pasFini: 0, prevu: 0, fait: 0, parS: {}, rv: { ok: 0, fragile: 0, rate: 0 }, eAj: 0, eOk: 0, eKo: 0 };
    (plans || []).forEach(function (p) {
      if (!p || !p.date || p.date < D0 || p.date > D) return;
      var bl = (p.blocks || []).filter(function (b) { return b.kind !== 'pause' && (!b.hors || b.horsRaison === 'arret'); });
      if (bl.some(function (b) { return b.done; })) r.soirs++;
      bl.forEach(function (b) {
        r.nb++; r.prevu += b.minutes || 0;
        if (!b.done) return;
        var m = b.reel != null ? b.reel : (b.minutes || 0), s = b.subject || 'autre';
        if (b.pasFini) r.pasFini++; else r.faites++;
        r.fait += m; r.parS[s] = (r.parS[s] || 0) + m;
      });
    });
    (lessons || []).forEach(function (l) { (l.history || []).forEach(function (h) { if (h.d >= D0 && h.d <= D && r.rv[h.r] != null) r.rv[h.r]++; }); });
    (errors || []).forEach(function (e) {
      if (e.createdOn >= D0 && e.createdOn <= D) r.eAj++;
      (e.history || []).forEach(function (h) { if (h.d >= D0 && h.d <= D) { if (h.ok) r.eOk++; else r.eKo++; } });
    });
    return r;
  }
  // Une phrase pour la notification du dimanche.
  function bilanPhrase(r) {
    if (!r.nb) return 'Pas de soirée suivie cette semaine. 3 questions pour bien lancer la suivante.';
    var t = r.faites + ' tâche' + (r.faites > 1 ? 's' : '') + ' faite' + (r.faites > 1 ? 's' : '') + ' sur ' + r.nb + ', ' + fmtDur(r.fait) + ' de travail';
    var nrv = r.rv.ok + r.rv.fragile + r.rv.rate;
    if (nrv) t += ', ' + nrv + ' révision' + (nrv > 1 ? 's' : '');
    return t + '. 3 questions pour préparer la semaine.';
  }

  function findId(list, id) { for (var i = 0; i < (list || []).length; i++) if (list[i] && list[i].id === id) return list[i]; return null; }
  // Effets d'un créneau coché. opts : { results: {id: 'ok'|'fragile'|'rate'} pour les séances et les erreurs,
  // ressenti: 'court'|'prevu'|'long' (ajuste le travail restant d'un DM ou d'une tâche), errors: [...] }.
  // opts : results (séance ou erreur → rate/fragile/ok, ou skip = pas eu le temps), reel (minutes réellement passées),
  // accompli (part de la tâche faite, en minutes prévues), pasFini, errors. Rend aussi « effet » (pour annuler exactement).
  function doneEffects(b, done, lessons, items, date, cfg, opts) {
    cfg = withDefaults(cfg);
    opts = opts || {};
    var res = opts.results || {}, out = { lessons: [], items: [], errors: [] }, pasFini = !!opts.pasFini;
    if (!b) return out;
    if (done && (b.kind === 'j0' || b.kind === 'sr' || b.kind === 'colle' || b.kind === 'ds' || b.kind === 'interro')) (b.lessons || []).forEach(function (l) {
      var L = findId(lessons, l.id), r = res[l.id] || (pasFini ? null : 'ok');
      if (L && r && r !== 'skip' && L.lastDone !== date) out.lessons.push({ id: L.id, upd: reviewLesson(L, r, date, cfg) });
    });
    if (done && b.kind === 'err') (b.refs || []).forEach(function (rid) {
      var E = findId(opts.errors, rid), r = res[rid] || (pasFini ? null : 'ok');
      if (E && r && r !== 'skip' && E.lastDone !== date) out.errors.push({ id: E.id, upd: reviewError(E, r !== 'rate', date, cfg) });
    });
    if (b.kind === 'dm' || b.kind === 'todo') (b.refs || []).forEach(function (rid) {
      var it = findId(items, rid); if (!it) return;
      var est = it.estMin || (it.type === 'dm' ? cfg.dm.defaultEstMin : cfg.todo.defaultEstMin), upd;
      if (done) {
        // Le temps réel compte ; l'estimation du devoir suit l'écart entre le temps passé et ce qui a été fait.
        var pm = b.minutesPrevues != null ? b.minutesPrevues : (b.minutes || 0), sp = opts.reel != null ? opts.reel : pm, acc = opts.accompli != null ? opts.accompli : pm;
        var dEst = Math.abs(sp - acc) >= 5 ? sp - acc : 0;
        if (opts.reel == null && opts.ressenti === 'court') dEst = -Math.round(pm * 0.25);
        if (opts.reel == null && opts.ressenti === 'long') dEst = Math.round(pm * 0.5);
        upd = { doneMin: Math.max(0, (it.doneMin || 0) + sp) };
        if (dEst) upd.estMin = Math.max(upd.doneMin, est + dEst);
        out.effet = { doneMin: sp, estMin: dEst };
      } else {
        var e = b.effet || { doneMin: b.minutes || 0, estMin: 0 };
        upd = { doneMin: Math.max(0, (it.doneMin || 0) - (e.doneMin || 0)) };
        if (e.estMin) upd.estMin = Math.max(upd.doneMin, est - e.estMin);
      }
      if (it.type === 'todo' || it.type === 'admin') {
        if (done && !pasFini && upd.doneMin >= (upd.estMin || est)) upd.status = 'done';
        if (!done && it.status === 'done') upd.status = 'open';
      }
      out.items.push({ id: it.id, upd: upd });
    });
    return out;
  }

  // ---------------------------------------------------------------- programmes
  function programmeFor(subject, date, items) {
    var best = null;
    (items || []).forEach(function (it) {
      if (it.type !== 'prog' || it.subject !== subject || it.status === 'archived' || !it.date) return;
      var to = it.until || addDays(weekStart(it.date), 6);
      if (it.date <= date && date <= to && (!best || best.date < it.date)) best = it;
    });
    return best;
  }

  // ---------------------------------------------------------------- candidats
  var KIND_ORDER = { j0: 1, colle: 2, ds: 3, interro: 4, dm: 5, err: 6, td: 7, sr: 8, todo: 9, lang: 10 };
  var CHAIN = { j0: 1, sr: 1, err: 1 };

  // Colles, DS et interros du jour, par matière : la première heure de la journée et ce que c'est.
  function epreuvesDuJour(D, events, items) {
    var out = {};
    function noter(s, h, quoi) { if (out[s] == null || h < out[s].h) out[s] = { h: h, quoi: quoi }; }
    (events || []).forEach(function (e) {
      if (!isColle(e) || e.allDay || !e.start || isVannaEvent(e) || e.start.slice(0, 10) !== D) return;
      noter(subjectOf(e.title), hm(e.start.slice(11, 16)), 'la colle');
    });
    (items || []).forEach(function (i) {
      if ((i.type === 'ds' || i.type === 'interro') && i.date === D && i.time) noter(i.subject || 'autre', hm(i.time), i.type === 'ds' ? 'le DS' : 'l’interro');
    });
    return out;
  }
  function buildCandidates(D, info, input, cfg) {
    var C = [], notes = [];
    var items = (input.items || []).filter(function (i) { return !i.status || i.status === 'open'; });
    var pool = (input.lessons || []).filter(function (l) { return !l.status || l.status === 'active' || l.status === 'reserve'; });
    var lessons = pool.filter(function (l) { return l.status !== 'reserve'; });
    var classDay = !!info.cours;
    var taken = {};  // séances déjà prises par une colle ou un DS : pas deux fois dans la soirée
    var epreuves = epreuvesDuJour(D, input.events, items);

    // 1. Cours du jour (J0) — jamais avant la fin du cours (« Je commence » à midi…)
    var finCoursDe = function (k) {
      var f = classDay ? classesOn(info.wd, cfg).filter(function (c) { return !k || c.s === k; }).map(function (c) { return hm(c.end || c.start); }) : [];
      return f.length ? fmtHM(Math.max.apply(null, f)) : undefined;
    };
    var j0 = lessons.filter(function (l) { return (l.stage || 0) === 0 && l.learnedOn === D; });
    if (j0.length) {
      var byS = {}, order = [];
      j0.forEach(function (l) { var k = l.subject || 'autre'; if (!byS[k]) { byS[k] = []; order.push(k); } byS[k].push(l); });
      order.forEach(function (k) {
        var m0 = byS[k].reduce(function (a, l) { return a + stageMin(l, cfg); }, 0);
        C.push({ kind: 'j0', key: 'j0:' + k, subject: k, title: 'Cours du jour — ' + low(cfg, k), minutes: clamp(up5(m0), 15, 90), minMinutes: 15, priority: 95, splittable: true, apres: finCoursDe(k),
          lessons: byS[k].map(function (l) { return lessonRef(l, cfg); }), detail: 'Page blanche de chaque cours, puis comparaison avec le poly. Note ce qui coince.' });
      });
    } else if (classDay) {
      var tt = classesOn(info.wd, cfg), seenS = {}, srs = [];
      tt.forEach(function (c) {
        if (cfg.srSubjects.indexOf(c.s) < 0) return;
        if (!seenS[c.s]) { seenS[c.s] = { m: cfg.sr.minutes[0], h: [] }; srs.push(c.s); } else seenS[c.s].m += 15;
        seenS[c.s].h.push(hText(c.start));
      });
      if (srs.length) srs.forEach(function (k) {
        C.push({ kind: 'j0', key: 'j0:' + k, subject: k, subjects: [k], title: 'Cours du jour — ' + low(cfg, k), minutes: clamp(seenS[k].m, 15, 45), minMinutes: 15, priority: 95, splittable: true, lessons: [], apres: finCoursDe(k),
          detail: 'Cours de ' + low(cfg, k) + ' aujourd’hui (' + seenS[k].h.join(', ') + '). Page blanche, puis note-le dans Vanna (« Vu en cours ») : les révisions se planifient toutes seules (demain, dans 2 jours, dans 4 jours…).' });
      });
      else C.push({ kind: 'j0', key: 'j0', title: 'Cours du jour — reprise à chaud', minutes: cfg.j0DefaultMin, minMinutes: 30, priority: 95, splittable: true, lessons: [], apres: finCoursDe(null),
        detail: 'Page blanche des cours du jour, puis note-les dans Vanna (« Vu en cours ») : les révisions se planifient toutes seules (demain, dans 2 jours, dans 4 jours…).' });
    }

    // 2. Colles (lues dans le colloscope de l'agenda)
    var seen = {};
    (input.events || []).forEach(function (e) {
      if (!isColle(e) || e.allDay || !e.start || isVannaEvent(e)) return;
      var X = e.start.slice(0, 10);
      if (X <= D || diffDays(D, X) > 4 || prepDay(X, cfg) !== D) return;
      var subj = subjectOf(e.title), key = 'colle:' + subj + ':' + X;
      if (seen[key]) return;
      seen[key] = 1;
      var prog = programmeFor(subj, X, items), t = colleTeacher(e);
      var chs = prog && prog.chapters && prog.chapters.length ? prog.chapters : null;
      var foc = chs ? focusLessons(pool, [subj], chs, D, cfg.focusMax, taken) : [];
      foc.forEach(function (l) { taken[l.id] = 1; });
      var when = relDay(D, X) + ' ' + hText(e.start.slice(11, 16));
      var what = subj === 'anglais'
        ? 'Écoute l’audio envoyé par la prof, prépare ta synthèse et ton commentaire.'
        : 'Questions de cours d’abord (énoncés et démonstrations), puis deux exercices types.';
      C.push({ kind: 'colle', key: key, subject: subj, title: 'Préparer la colle ' + withDe(cfg, subj), minutes: cfg.collePrep[subj] || cfg.collePrep['default'], minMinutes: 30, priority: 100, splittable: true,
        refs: prog ? [prog.id] : [], lessons: foc.map(function (l) { return lessonRef(l, cfg); }),
        detail: 'Colle ' + when + (t ? ' avec ' + t : '') + (e.location ? ' (' + e.location + ')' : '') + '. ' +
          (chs ? dot('Au programme : ' + chapterNote(pool, [subj], chs)) + ' ' + (foc.length ? 'Page blanche des séances ci-dessous, les plus fragiles d’abord, puis deux exercices types.' : what)
            : (prog && prog.programme ? dot('Programme : ' + trunc(prog.programme, 300)) + ' ' : 'Indique dans Vanna les chapitres au programme (onglet Cours) pour savoir quoi revoir. ') + what) });
      notes.push(cap(when) + ' : colle ' + withDe(cfg, subj) + (t ? ' avec ' + t : '') + '. Préparation prévue aujourd’hui.');
    });

    // 3. DS
    var seenDs = {};
    items.filter(function (i) { return i.type === 'ds' && i.date && i.date > D; }).forEach(function (it) {
      var dd = diffDays(D, it.date);
      if (dd > 3) return;
      var subj = it.subject || 'autre', multi = Array.isArray(it.subjects) && it.subjects.length > 1;
      if (seenDs[it.date + ':' + subj]) return;
      seenDs[it.date + ':' + subj] = 1;
      var dsSubj = multi ? it.subjects : [subj], dsCh = it.chapters && it.chapters.length ? it.chapters : null;
      var dsFoc = dsCh ? focusLessons(pool, dsSubj, dsCh, D, cfg.focusMax, taken) : [];
      dsFoc.forEach(function (l) { taken[l.id] = 1; });
      C.push({ kind: 'ds', key: 'ds:' + it.id, subject: subj, title: multi ? 'Réviser le DS : ' + it.title : 'Réviser le DS ' + withDe(cfg, subj), minutes: cfg.dsPrep[dd - 1], minMinutes: 30, priority: [96, 86, 76][dd - 1], splittable: true, refs: [it.id],
        lessons: dsFoc.map(function (l) { return lessonRef(l, cfg); }),
        detail: dot('DS ' + relDay(D, it.date) + (it.time ? ' à ' + hText(it.time) : '')) + ' ' + (dsCh ? dot('Au programme : ' + chapterNote(pool, dsSubj, dsCh)) + ' ' : it.programme ? dot('Programme : ' + trunc(it.programme, 300)) + ' ' : '') +
          (dd === 1 ? 'Relis tes fiches et fais une partie d’un sujet type en temps limité. Couche-toi tôt.' : 'Page blanche des chapitres au programme, puis exercices classiques.') });
      if (dd === 1) notes.push('Demain' + (it.time ? ' ' + hText(it.time) : '') + ' : ' + (multi ? it.title : 'DS ' + withDe(cfg, subj)) + '. Révision ciblée aujourd’hui, coucher tôt.');
    });

    // 4. Interros
    items.filter(function (i) { return i.type === 'interro' && i.date && i.date > D; }).forEach(function (it) {
      var dd = diffDays(D, it.date);
      if (dd > 2) return;
      C.push({ kind: 'interro', key: 'int:' + it.id, subject: it.subject || 'autre', title: it.title || 'Préparer l’interro', minutes: dd === 1 ? (it.estMin || 40) : 20, minMinutes: 15, priority: dd === 1 ? 92 : 70, splittable: false, refs: [it.id],
        detail: dot('Interro ' + relDay(D, it.date)) + (it.programme ? ' ' + dot('Sur : ' + trunc(it.programme, 300)) : '') });
    });

    // 5. DM / DL
    var bestDm = {};
    items.filter(function (i) { return i.type === 'dm' && i.date; }).forEach(function (it) {
      var k = it.date + ':' + (it.subject || 'autre');
      if (!bestDm[k] || (it.doneMin || 0) > (bestDm[k].doneMin || 0)) bestDm[k] = it;
    });
    Object.keys(bestDm).map(function (k) { return bestDm[k]; }).forEach(function (it) {
      if (it.start && it.start > D) return;
      var est = it.estMin || cfg.dm.defaultEstMin, rem = Math.max(0, est - (it.doneMin || 0));
      if (rem <= 0) return;
      if (it.date < D) { if ((it.doneMin || 0) < est) notes.push('En retard : « ' + it.title + ' » (à rendre ' + fmtDay(it.date) + '). Coche-le dans Échéances s’il est rendu.'); return; }
      if (it.date === D) { notes.push('À rendre aujourd’hui : « ' + it.title + ' ».'); return; }
      var n = 0;
      for (var d = D; d < it.date; d = addDays(d, 1)) if (dayInfo(d, cfg).windows.length) n++;
      n = Math.max(1, n);
      var dd = diffDays(D, it.date);
      var chunk = dd === 1 ? Math.min(rem, 150) : Math.min(rem, clamp(up5(rem / n), cfg.dm.chunkMin, cfg.dm.chunkMax));
      C.push({ kind: 'dm', key: 'dm:' + it.id, subject: it.subject || 'autre', title: it.title || ('DM ' + withDe(cfg, it.subject)), minutes: chunk, minMinutes: 30, priority: dd === 1 ? 97 : Math.round(70 + 20 / n), splittable: true, refs: [it.id],
        detail: dot('À rendre ' + relDay(D, it.date)) + ' Reste environ ' + fmtDur(rem) + ' de travail.' + (it.notes && it.source !== 'planning' ? ' ' + dot(trunc(it.notes, 200)) : '') });
      if (dd === 1) notes.push('« ' + it.title + ' » à rendre demain.');
    });

    // 6. Révisions espacées (J+1, J+2, J+4…)
    var due = lessons.filter(function (l) { return !taken[l.id] && !((l.stage || 0) === 0 && l.learnedOn === D) && l.nextDue && l.nextDue <= D; });
    due.sort(function (a, b) { return a.nextDue < b.nextDue ? -1 : a.nextDue > b.nextDue ? 1 : (a.stage || 0) - (b.stage || 0); });
    var tot = 0, inc = [], post = [];
    due.forEach(function (l) { var m = stageMin(l, cfg); if (tot + m <= cfg.sr.capMin || !inc.length) { inc.push(l); tot += m; } else post.push(l); });
    if (inc.length) {
      var srBy = {}, srOrder = [];
      inc.forEach(function (l) { var k = l.subject || 'autre'; if (!srBy[k]) { srBy[k] = []; srOrder.push(k); } srBy[k].push(l); });
      srOrder.forEach(function (k) {
        var ls = srBy[k], mm = ls.reduce(function (a, l) { return a + stageMin(l, cfg); }, 0);
        C.push({ kind: 'sr', key: 'sr:' + k, subject: k, title: 'Révisions de ' + low(cfg, k), minutes: Math.max(10, up5(mm)), minMinutes: 10, priority: 80 + Math.min(10, diffDays(ls[0].nextDue, D) * 2), splittable: true,
          lessons: ls.map(function (l) { return lessonRef(l, cfg); }),
          detail: 'Page blanche rapide de chaque séance, puis vérification. Dis ensuite si c’était raté, fragile ou solide.' });
      });
    }
    // 6 bis. Cahier d'erreurs : exercices ratés à refaire sans aide
    var errs = (input.errors || []).filter(function (e) { return (!e.status || e.status === 'active') && e.nextDue && e.nextDue <= D; });
    errs.sort(function (a, b) { return a.nextDue < b.nextDue ? -1 : a.nextDue > b.nextDue ? 1 : 0; });
    var eTot = 0, eBy = {}, eOrder = [];
    errs.forEach(function (e) {
      if (eTot + cfg.err.minutes > cfg.err.capMin && eTot) return;
      eTot += cfg.err.minutes;
      var k = e.subject || 'autre';
      if (!eBy[k]) { eBy[k] = []; eOrder.push(k); }
      eBy[k].push(e);
    });
    eOrder.forEach(function (k) {
      var es = eBy[k];
      C.push({ kind: 'err', key: 'err:' + k, subject: k, title: 'Refaire mes erreurs — ' + low(cfg, k), minutes: es.length * cfg.err.minutes, minMinutes: cfg.err.minutes, priority: 82 + Math.min(8, diffDays(es[0].nextDue, D) * 2), splittable: true,
        refs: es.map(function (e) { return e.id; }), errors: es.map(function (e) { return errorRef(e); }),
        detail: 'Refais sans regarder la correction : ' + es.map(function (e) { return errorRef(e).label; }).join(' ; ') + '. Dis ensuite si c’est réussi.' });
    });
    if (post.length) notes.push(post.length + (post.length > 1 ? ' révisions reportées' : ' révision reportée') + ' à un autre jour (plafond de ' + cfg.sr.capMin + ' min par jour).');

    // 7. Démarches et petites tâches
    var softDay = !info.cours;
    items.filter(function (i) { return (i.type === 'todo' || i.type === 'admin') && (!i.start || i.start <= D); }).map(function (it) {
      var est = it.estMin || cfg.todo.defaultEstMin, rem = Math.max(0, est - (it.doneMin || 0));
      var dd = it.date ? diffDays(D, it.date) : null;
      if (!rem) return null;
      if (it.preferWeekend && !softDay && (dd === null || dd > 3)) return null;
      var pr = dd === null ? 45 : dd < 0 ? (it.type === 'admin' ? 90 : 75) : dd === 0 ? 94 : Math.round(60 + 30 / dd);
      if (dd !== null && dd < 0) notes.push('En retard : « ' + it.title + ' ».');
      // Due aujourd'hui : à finir avant son heure, ou avant la colle (le DS, l'interro) de la matière ce jour-là.
      var ep = dd === 0 ? (it.time ? { h: hm(it.time), quoi: '' } : epreuves[it.subject || 'autre']) : null;
      var quand = it.date ? (ep ? 'À finir avant ' + (ep.quoi ? ep.quoi + ' de ' : '') + hText(fmtHM(ep.h)) : 'À faire avant le ' + fmtDay(it.date)) : '';
      var c = { kind: 'todo', key: 'todo:' + it.id, subject: it.subject || 'autre', title: it.title || 'Tâche', minutes: Math.max(cfg.todo.minMin, Math.min(rem, cfg.todo.chunkMax)), minMinutes: cfg.todo.minMin, priority: ep ? Math.max(pr, 99) : pr, splittable: false, refs: [it.id],
        detail: quand + (quand && it.notes ? ' — ' : '') + (it.notes ? dot(trunc(it.notes, 300)) : '') };
      if (ep) c.avant = fmtHM(ep.h);
      return c;
    }).filter(Boolean).sort(function (a, b) { return b.priority - a.priority; }).slice(0, cfg.todo.maxPerDay).forEach(function (c) { C.push(c); });

    // 7 bis. Petits créneaux de français et d'anglais, certains soirs (pas un jour de colle, DS ou interro de la matière).
    ['anglais', 'francais'].forEach(function (s) {
      var L = cfg.langues && cfg.langues[s];
      if (!L || !(L.minutes > 0) || !info.windows.length) return;
      var jours = L.jours || [], pos = jours.indexOf(weekday(D));
      if (pos < 0) return;
      if (epreuves[s] || C.some(function (c) { return c.subject === s && /^(colle|ds|interro)$/.test(c.kind); })) return;
      var acts = (L.activites || []).filter(function (a) { return String(a || '').trim(); });
      var k = Math.floor(diffDays('2026-01-05', D) / 7) * Math.max(1, jours.length) + pos;
      var a = acts.length ? String(acts[((k % acts.length) + acts.length) % acts.length]).trim() : '';
      var court = a.split(/\s*:\s*/)[0], lab = s === 'anglais' ? 'Anglais' : 'Français';
      C.push({ kind: 'lang', key: 'lang:' + s, subject: s, title: lab + (a.indexOf(':') > 0 && court.length <= 30 ? ' · ' + court.toLowerCase() : ''), minutes: L.minutes, minMinutes: L.minutes,
        priority: L.priorite || PRIO_DEFAUT.lang, splittable: false, detail: a ? dot(a) : 'Petit créneau ' + withDe(cfg, s) + '.' });
    });

    // 8. Exercices / TD pour remplir le reste du temps
    var used = {};
    C.forEach(function (c) { if (c.subject) used[c.subject] = 1; });
    var prefs = [];
    (input.events || []).forEach(function (e) {
      if (!isColle(e) || !e.start) return;
      var dd = diffDays(D, e.start.slice(0, 10));
      if (dd >= 2 && dd <= 3) prefs.push({ s: subjectOf(e.title), why: 'de la colle ' + relDay(D, e.start.slice(0, 10)) });
    });
    items.forEach(function (it) {
      if (it.type === 'ds' && it.date) { var dd = diffDays(D, it.date); if (dd >= 4 && dd <= 7) prefs.push({ s: it.subject, why: 'du DS ' + relDay(D, it.date) }); }
    });
    var rot = cfg.fillSubjects.slice(), off = diffDays('2026-01-05', D) % rot.length;
    if (off < 0) off += rot.length;
    rot = rot.slice(off).concat(rot.slice(0, off));
    rot.forEach(function (s) { prefs.push({ s: s, why: '' }); });
    var picked = [], k;
    for (k = 0; k < prefs.length && picked.length < cfg.tdFill.maxBlocks; k++) {
      var p = prefs[k];
      if (!p.s || p.s === 'autre' || cfg.fillSubjects.indexOf(p.s) < 0) continue;
      if (picked.some(function (x) { return x.s === p.s; })) continue;
      if (used[p.s] && !p.why && picked.length + 1 < cfg.tdFill.maxBlocks && rot.some(function (s) { return !used[s] && !picked.some(function (x) { return x.s === s; }); })) continue;
      picked.push(p);
    }
    picked.forEach(function (p, i) {
      var cur = (cfg.current && cfg.current[p.s]) || '';
      C.push({ kind: 'td', key: 'td:' + p.s, subject: p.s, title: 'Exercices ' + withDe(cfg, p.s), minutes: cfg.tdFill.blockMin, minMinutes: 20, priority: 10 - i, splittable: true,
        detail: (p.why ? 'En vue ' + p.why + '. ' : '') + 'Refais les exercices du TD' + (cur ? ' (' + cur + ')' : '') + ' que tu n’as pas réussis seul, puis un nouvel exercice sans regarder la correction.' });
    });

    return { candidates: C, notes: notes, postponed: post.map(function (l) { return lessonRef(l, cfg); }) };
  }

  // Plan minimal : les urgences, un cours du jour court et les révisions dues, rien d'autre.
  function minimalCandidates(C, cfg) {
    var out = [], sr = 0;
    C.forEach(function (c) {
      if (c.kind === 'colle' || c.kind === 'interro') out.push(c);
      else if ((c.kind === 'ds' || c.kind === 'dm' || c.kind === 'todo') && c.priority >= 90) out.push(c);
      else if (c.kind === 'j0') out.push(merge(c, { minutes: Math.min(c.minutes, cfg.minimal.j0Min), minMinutes: Math.min(c.minMinutes, cfg.minimal.j0Min) }));
      else if (c.kind === 'sr' && sr < cfg.minimal.srCapMin) { var m = Math.min(c.minutes, cfg.minimal.srCapMin - sr); sr += m; out.push(merge(c, { minutes: Math.max(10, m), minMinutes: 10 })); }
    });
    return out;
  }

  // ---------------------------------------------------------------- placement
  // Le choix se fait par priorité, la pose dans l'ordre des genres (cours du jour d'abord…). Les longues pauses
  // peuvent faire déborder une tâche importante posée en dernier : on réserve alors ce temps et on recommence,
  // pour que ce soit toujours le moins prioritaire qui saute.
  function avantDe(c) { return c && c.avant ? hm(c.avant) : Infinity; }
  function libreAvant(free, a) { return free.reduce(function (s, f) { return s + Math.max(0, Math.min(f[1], a) - f[0]); }, 0); }
  function allocate(free, cands, cfg, fill, deja) {
    var reserve = 0, res, i;
    var impossibles = cands.filter(function (c) { return c.avant && libreAvant(free, hm(c.avant)) < (c.splittable ? c.minMinutes : c.minutes); });
    cands = cands.filter(function (c) { return impossibles.indexOf(c) < 0; });
    for (i = 0; i < 6; i++) {
      res = allocateOnce(free, cands, cfg, fill, reserve, deja);
      var placed = res.blocks.filter(function (b) { return b.kind !== 'pause'; });
      if (!placed.length || !res.pending.length) break;
      var minP = Math.min.apply(null, placed.map(function (b) { return b.priority; }));
      var inv = res.pending.filter(function (c) { return c.priority > minP && !c.avant; });
      if (!inv.length) break;
      reserve += inv.reduce(function (a, c) { return a + c.minutes; }, 0);
    }
    res.overflow = impossibles.concat(res.overflow);
    return res;
  }
  // Pas de petites pauses entre les tâches (2.10) : seulement une vraie pause après longPause.afterMin de travail d'affilée.
  function allocateOnce(free, cands, cfg, fill, reserve, deja) {
    var pause = 0, total = Math.max(0, free.reduce(function (a, f) { return a + f[1] - f[0]; }, 0) - (reserve || 0)), used = 0;
    fill = fill == null ? 1 : fill;
    var chosen = [], overflow = [];
    cands.slice().sort(function (a, b) { return b.priority - a.priority; }).forEach(function (c) {
      // Les urgences peuvent prendre la marge ; le reste s'arrête à « fill » du temps libre.
      var limit = c.priority >= 90 ? total : Math.floor(total * fill);
      var gap = chosen.length ? pause : 0, cost = c.minutes + gap, budget = limit - used;
      if (cost <= budget) { chosen.push(c); used += cost; return; }
      var m = down5(budget - gap);
      if (c.splittable && m >= c.minMinutes) {
        chosen.push(merge(c, { minutes: m, partial: true }));
        overflow.push(merge(c, { minutes: c.minutes - m, partial: true }));
        used += m + gap;
        return;
      }
      overflow.push(c);
    });
    chosen.sort(function (a, b) { return (avantDe(a) - avantDe(b)) || (KIND_ORDER[a.kind] - KIND_ORDER[b.kind]) || (b.priority - a.priority); });
    var queue = [];
    chosen.forEach(function (c) {
      var parts = Math.ceil(c.minutes / cfg.blockMaxMin);
      if (parts <= 1) { queue.push(c); return; }
      var each = up5(c.minutes / parts), rest = c.minutes;
      for (var i = 1; i <= parts; i++) { var m = Math.min(each, rest); rest -= m; if (m > 0) queue.push(merge(c, { minutes: m, part: i, parts: parts })); }
    });
    var blocks = [], pending = queue, prev = null;
    var lp = cfg.longPause || { afterMin: 9999, min: 25 }, since = 0;
    free.forEach(function (f, fi) {
      var t = f[0], first = true;
      since = fi === 0 ? (deja || 0) : 0;
      while (pending.length) {
        var gap = pending.length && pauseAvant(since, pending[0].minutes, lp) ? lp.min : 0, room = f[1] - t - gap, idx = -1, j;
        // place d'une tâche ici : jusqu'à la fin du créneau, et pas au-delà de son heure limite
        var place = function (x) { return x.apres && hm(x.apres) > t + gap ? -1 : Math.min(room, avantDe(x) - t - gap); };
        for (j = 0; j < pending.length; j++) if (pending[j].minutes <= place(pending[j])) { idx = j; break; }
        var c;
        if (idx >= 0) c = pending.splice(idx, 1)[0];
        else {
          var sj = -1;
          for (j = 0; j < pending.length; j++) if (pending[j].splittable && place(pending[j]) >= Math.max(pending[j].minMinutes, 20)) { sj = j; break; }
          if (sj < 0) {
            var tj = null;
            for (j = 0; j < pending.length; j++) {
              var aj = pending[j].apres ? hm(pending[j].apres) : null;
              if (aj != null && aj > t && aj + Math.min(pending[j].minutes, pending[j].splittable ? pending[j].minMinutes : pending[j].minutes) <= Math.min(f[1], avantDe(pending[j])) && (tj == null || aj < tj)) tj = aj;
            }
            if (tj == null) break;
            if (tj - t >= 15) since = 0;
            t = tj; continue;
          }
          var m = down5(place(pending[sj])), p = pending[sj];
          c = merge(p, { minutes: m, partial: true });
          if (p.minutes - m >= 10) pending[sj] = merge(p, { minutes: p.minutes - m });
          else pending.splice(sj, 1);
        }
        if (gap) { blocks.push({ kind: 'pause', start: t, end: t + gap, minutes: gap, long: true }); since = 0; }
        blocks.push(merge(c, { start: t + gap, end: t + gap + c.minutes }));
        t += gap + c.minutes;
        since += c.minutes;
        first = false;
        prev = c.kind;
      }
    });
    return { blocks: blocks, overflow: overflow.concat(pending), pending: pending };
  }

  // ---------------------------------------------------------------- recalcul
  var PRIO_DEFAUT = { colle: 100, j0: 95, interro: 92, ds: 90, err: 82, sr: 80, lang: 75, dm: 70, todo: 60, td: 10 };
  function revenants(anciens, reste, have, items) {
    var ouverts = {}, out = [], vus = {};
    items.forEach(function (i) { if (!i.status || i.status === 'open') ouverts[i.id] = 1; });
    anciens.forEach(function (b) {
      if (!b || b.kind === 'pause' || b.done || !b.key) return;
      var k = b.key.split('#')[0];
      if (vus[k] || have[k] || !(reste[k] > 0)) return;
      vus[k] = 1;
      // Devoir, tâche ou épreuve fermés entre-temps : rien à replacer.
      if (/^(dm|todo|ds|interro)$/.test(b.kind) && (b.refs || []).some(function (r) { return !ouverts[r]; })) return;
      var m = reste[k];
      out.push({ kind: b.kind, key: k, subject: b.subject || null, subjects: b.subjects, title: String(b.title || '').replace(/ \(\d+\/\d+\)$/, ''),
        detail: b.detail || '', refs: b.refs || [], lessons: b.lessons || [], errors: b.errors,
        minutes: m, minMinutes: Math.min(15, m), priority: b.priority != null ? b.priority : (PRIO_DEFAUT[b.kind] || 50), splittable: true, avant: b.avant, apres: b.apres });
    });
    return out;
  }

  // ---------------------------------------------------------------- au fil de la soirée (2.10)
  // Vassil décide quand il change de tâche : la tâche en cours l'attend ; « Fait » ou « Pas fini » font repartir la
  // suite de l'heure du clic, dans le même ordre ; ce qui ne rentre plus passe en « Ne rentre plus ce soir »
  // (le moins important d'abord) ; une vraie pause seulement quand il le faut.
  var OBLIGATOIRE = 90;   // préparation de la colle, DM pour demain, DS ou interro proche, cours du jour
  function intervallesPlan(p) { return ((p.free && p.free.length ? p.free : p.windows) || []).map(function (f) { return [hm(f[0]), hm(f[1])]; }); }
  function finSoiree(p) { var f = intervallesPlan(p); return f.length ? f[f.length - 1][1] : null; }
  function parDebut(a, b) { return (hm(a.start) - hm(b.start)) || ((a.rang || 0) - (b.rang || 0)); }
  function taches(p) { return (p.blocks || []).filter(function (b) { return b.kind !== 'pause'; }); }
  function premiereAFaire(p) { var t = taches(p).filter(function (b) { return !b.done && !b.hors; }).sort(parDebut); return t[0] || null; }
  // Pendant une pause demandée par Vassil, aucune tâche n'est en cours : tout attend « Je reprends ».
  function enCours(p, t) { if (p.pause) return null; var b = premiereAFaire(p); return b && hm(b.start) <= t ? b : null; }

  // Minutes de travail d'affilée juste avant t (une coupure de 15 min ou une vraie pause remet à zéro).
  // Faut-il une vraie pause avant une tâche de m minutes, après « since » minutes de travail d'affilée ?
  // Oui au-delà de afterMin, ou si la tâche ferait dépasser afterMin de plus de 30 min (pas 2 h 30 sans s'arrêter).
  function pauseAvant(since, m, lp) { return since >= lp.afterMin || (since >= lp.afterMin / 2 && since + m > lp.afterMin + 30); }
  function travailContinu(blocks, t, idEnCours) {
    var iv = [];
    (blocks || []).forEach(function (b) {
      if (b.kind === 'pause' || b.hors) return;
      if (b.done) iv.push([hm(b.start), Math.min(hm(b.end), t)]);
      else if (idEnCours && b.id === idEnCours) iv.push([hm(b.start), t]);
    });
    iv = iv.filter(function (x) { return x[0] < x[1]; }).sort(function (a, b) { return b[1] - a[1]; });
    var cont = 0, bord = t;
    for (var i = 0; i < iv.length; i++) {
      if (bord - iv[i][1] >= 15) break;
      cont += iv[i][1] - Math.max(iv[i][0], 0); bord = iv[i][0];
    }
    return cont;
  }

  // Pose les tâches dans l'ordre, à partir de « depuis », dans les créneaux libres.
  function poser(liste, free, depuis, cont, lp) {
    var iv = free.filter(function (f) { return f[1] > depuis; }).map(function (f) { return [Math.max(f[0], depuis), f[1]]; });
    var out = [], dehors = [], k = 0, t = depuis;
    for (var i = 0; i < liste.length; i++) {
      var c = liste[i], ok = false;
      while (k < iv.length) {
        if (t < iv[k][0]) { if (iv[k][0] - t >= 15) cont = 0; t = iv[k][0]; }
        if (c.apres && t < hm(c.apres)) { if (hm(c.apres) >= iv[k][1]) { k++; continue; } if (hm(c.apres) - t >= 15) cont = 0; t = hm(c.apres); }
        var pz = pauseAvant(cont, c.minutes, lp) ? lp.min : 0;
        if (t + c.minutes > avantDe(c)) break;   // trop tard pour son heure limite
        if (t + pz + c.minutes > avantDe(c)) pz = 0;
        if (t + pz + c.minutes <= iv[k][1]) {
          if (pz) { out.push({ kind: 'pause', start: t, end: t + pz, minutes: pz, long: true }); t += pz; cont = 0; }
          out.push(merge(c, { start: t, end: t + c.minutes })); t += c.minutes; cont += c.minutes; ok = true; break;
        }
        k++;
      }
      if (!ok) dehors.push(c);
    }
    return { blocs: out, dehors: dehors };
  }
  function inserer(liste, h) { var out = liste.slice(), i = 0; while (i < out.length && (out[i].rang || 0) <= (h.rang || 0)) i++; out.splice(i, 0, h); return out; }
  // Fait rentrer ce qui peut : le moins important saute d'abord ; ce qui a sauté revient s'il reste de la place,
  // le plus important d'abord, quitte à être raccourci (devoirs, tâches, exercices).
  function caser(liste, free, depuis, cont, lp) {
    var garde = liste.slice(), sortis = [], i, n;
    for (n = 0; n < 80 && garde.length; n++) {
      if (!poser(garde, free, depuis, cont, lp).dehors.length) break;
      var v = 0;
      for (i = 1; i < garde.length; i++) if ((garde[i].priority || 0) <= (garde[v].priority || 0)) v = i;
      sortis.push(garde.splice(v, 1)[0]);
    }
    sortis.sort(function (a, b) { return ((b.priority || 0) - (a.priority || 0)) || ((a.rang || 0) - (b.rang || 0)); });
    var hors = [];
    sortis.forEach(function (h) {
      var essai = inserer(garde, h);
      if (!poser(essai, free, depuis, cont, lp).dehors.length) { garde = essai; return; }
      if (/^(dm|todo|td)$/.test(h.kind)) {
        for (var m = down5(h.minutes - 5); m >= 15; m -= 5) {
          essai = inserer(garde, merge(h, { minutes: m }));
          if (!poser(essai, free, depuis, cont, lp).dehors.length) { garde = essai; hors.push(merge(h, { minutes: h.minutes - m, resteDe: h.id })); return; }
        }
      }
      hors.push(h);
    });
    return { blocs: poser(garde, free, depuis, cont, lp).blocs, hors: hors };
  }

  // Heure à laquelle il faut passer à la suite pour que « need » minutes tiennent encore avant la fin de la soirée.
  function heureLimite(free, need) {
    for (var k = free.length - 1; k >= 0; k--) { var d = free[k][1] - free[k][0]; if (d >= need) return free[k][1] - need; need -= d; }
    return free.length ? free[0][0] : null;
  }
  function besoin(liste, lp) { var m = liste.reduce(function (a, x) { return a + x.minutes; }, 0); return m + Math.floor(m / lp.afterMin) * lp.min; }
  // Pour chaque tâche : jusqu'à quelle heure on peut la prolonger sans perdre une tâche indispensable de la suite.
  // Jusqu'à quelle heure prolonger la tâche en cours sans perdre ce qui suit d'indispensable (« suite », dans l'ordre) :
  // tout doit tenir avant la fin de la soirée, et chaque tâche « avant HH:MM » avant son heure.
  function limiteSuite(free, suite, lp) {
    var oblig = suite.filter(function (x) { return (x.priority || 0) >= OBLIGATOIRE; });
    var h = oblig.length ? heureLimite(free, besoin(oblig, lp)) : null, pour = oblig;
    suite.forEach(function (x, i) {
      if (!x.avant) return;
      var a = hm(x.avant), avantLui = suite.slice(0, i + 1).filter(function (y) { return y === x || (y.priority || 0) >= OBLIGATOIRE; });
      var fr = free.filter(function (f) { return f[0] < a; }).map(function (f) { return [f[0], Math.min(f[1], a)]; });
      var hx = heureLimite(fr, besoin(avantLui, lp));
      if (hx != null && (h == null || hx < h)) { h = hx; pour = [x]; }
    });
    return h == null ? null : { h: h, pour: pour.slice(0, 3).map(function (x) { return x.title; }) };
  }
  function poserLimites(blocks, free, cfg) {
    var lp = (cfg && cfg.longPause) || { afterMin: 110, min: 25 };
    blocks.forEach(function (b) { delete b.limite; delete b.limitePour; });
    var t = blocks.filter(function (b) { return b.kind !== 'pause' && !b.done && !b.hors; }).sort(parDebut);
    t.forEach(function (b, i) {
      var r = limiteSuite(free, t.slice(i + 1), lp);
      // une tâche « avant HH:MM » ne se prolonge pas au-delà de son heure
      // sa propre heure limite (la colle commence) : pas de « Passe à la suite » à ce moment-là, la colle s'en charge
      if (b.avant && (!r || hm(b.avant) < r.h)) r = { h: hm(b.avant), pour: [] };
      if (!r) return;
      if (r.h < hm(b.end)) r.h = hm(b.end);
      b.limite = fmtHM(r.h);
      b.limitePour = r.pour;
    });
  }

  // Refait la suite du plan à partir de opts.depuis (minutes). opts.enCours : tâche commencée qui continue (affichage
  // d'un dépassement) ; opts.suite : fin d'une tâche pas finie, à remettre en fin de soirée.
  function reorganiser(p, opts) {
    var cfg = withDefaults(opts.cfg || {}), lp = cfg.longPause || { afterMin: 110, min: 25 };
    var depuis = opts.depuis, free = intervallesPlan(p), seq = p.seq || 0, enC = opts.enCours || null;
    var tout = p.blocks || [];
    // une vraie pause passée n'est gardée que si elle a eu lieu (pas pendant une tâche faite qui a débordé dessus)
    var faites = tout.filter(function (b) { return b.kind !== 'pause' && b.done; });
    var aEuLieu = function (pz) { return pz.manuelle || !faites.some(function (f) { return hm(f.start) < hm(pz.end) && hm(pz.start) < hm(f.end); }); };
    var gardes = tout.filter(function (b) { return b.kind === 'pause' ? (b.long && hm(b.end) <= depuis && aEuLieu(b)) : (b.done || b.id === enC); }).map(function (b) { return merge(b, {}); });
    var todo = tout.filter(function (b) { return b.kind !== 'pause' && !b.done && b.id !== enC; }).map(function (b, i) {
      var c = merge(b, {}); delete c.hors; delete c.limite; delete c.limitePour;
      if (c.rang == null) c.rang = 500 + i;
      if (c.priority == null) c.priority = PRIO_DEFAUT[c.kind] || 50;
      return c;
    });
    if (opts.suite) {
      var mr = todo.concat(gardes).reduce(function (a, b) { return Math.max(a, b.rang || 0); }, 0);
      todo.push(merge(opts.suite, { rang: mr + 1 }));
    }
    // un morceau mis de côté rejoint sa tâche
    var parId = {};
    todo.forEach(function (b) { if (!b.resteDe) parId[b.id] = b; });
    todo = todo.filter(function (b) {
      if (!b.resteDe) return true;
      var src = parId[b.resteDe];
      if (src) { src.minutes += b.minutes; return false; }
      delete b.resteDe; return true;
    });
    todo.sort(function (a, b) { return (avantDe(a) - avantDe(b)) || (a.rang - b.rang); });
    var r = caser(todo, free, depuis, travailContinu(tout, depuis, enC), lp);
    var placed = r.blocs.map(function (b) {
      var o = merge(b, { start: fmtHM(b.start), end: fmtHM(b.end) });
      if (o.kind === 'pause') o.id = 'q' + (++seq);
      return o;
    });
    var fin = free.length ? fmtHM(Math.max(depuis, free[free.length - 1][1])) : fmtHM(depuis);
    var hors = r.hors.map(function (b) {
      var o = merge(b, { start: fin, end: fin, hors: true });
      if (o.resteDe) o.id = 'n' + (++seq);
      return o;
    });
    gardes.sort(parDebut);
    var blocks = gardes.concat(placed, hors);
    poserLimites(blocks, free, cfg);
    var libre = free.reduce(function (a, f) { return a + Math.max(0, f[1] - Math.max(f[0], depuis)); }, 0);
    var prevu = placed.reduce(function (a, b) { return a + b.minutes; }, 0);
    var out = merge(p, { seq: seq, marge: Math.max(0, libre - prevu) });
    out.blocks = blocks;
    out.minutes = blocks.filter(function (b) { return b.kind !== 'pause' && !b.hors; }).reduce(function (a, b) { return a + b.minutes; }, 0);
    return out;
  }

  // Affichage pendant un dépassement : la tâche en cours attend, la suite part de maintenant (rien n'est enregistré).
  function apercu(p, t, cfg) {
    var c = enCours(p, t);
    if (!c || hm(c.end) >= t) return null;
    var r = reorganiser(p, { depuis: t, enCours: c.id, cfg: cfg });
    var lp = withDefaults(cfg).longPause;
    var suite = r.blocks.filter(function (b) { return b.kind !== 'pause' && !b.done && !b.hors && b.id !== c.id; }).sort(parDebut);
    var lim = limiteSuite(intervallesPlan(p), suite, lp);
    if (c.avant && (!lim || hm(c.avant) < lim.h)) lim = { h: hm(c.avant), pour: [] };
    return { plan: r, id: c.id, depasse: t - hm(c.end), limite: lim ? fmtHM(lim.h) : null, limitePour: lim ? lim.pour : [] };
  }

  // Une ligne : ce qui vient maintenant (le reste se voit dans la liste).
  function messageSuite(p, t, suiteId, kindSuite, pasFini) {
    var bl = p.blocks || [];
    var apres = bl.filter(function (x) { return !x.hors && !x.done && hm(x.start) >= t; }).sort(function (a, b) { return hm(a.start) - hm(b.start); });
    var next = apres.filter(function (x) { return x.kind !== 'pause'; })[0];
    var pz = apres[0] && apres[0].kind === 'pause' ? apres[0] : null;
    var suite = pz ? 'vraie pause jusqu’à ' + pz.end + (next ? ', puis ' + next.title : '') : next ? 'ensuite : ' + next.title + ', jusqu’à ' + next.end : 'plus rien de prévu ce soir';
    if (!pasFini) return '✓ ' + suite.charAt(0).toUpperCase() + suite.slice(1) + '.';
    var s = suiteId ? findId(bl, suiteId) : null;
    var fin = !suiteId ? '' : s && !s.hors ? 'la fin revient à ' + s.start : /^(dm|todo|sr|err|colle|ds|interro)$/.test(kindSuite) ? 'la fin passe aux jours suivants' : 'pas la place ce soir pour la fin';
    return 'Pas fini' + (fin ? ' : ' + fin : '') + ' · ' + suite + '.';
  }

  // Coche (« fait »), « pasfini » ou décoche (« annuler ») une tâche. ctx : { now (minutes), nowIso, aujourdhui, cfg,
  // lessons, items, errors, results, via, ressenti }. Rend { plan, lessons, items, errors, message, deja }.
  function terminer(p0, id, mode, ctx) {
    var cfg = withDefaults(ctx.cfg || {}), lp = cfg.longPause || { afterMin: 110, min: 25 };
    var p = JSON.parse(JSON.stringify(p0)), b = findId(p.blocks, id);
    var out = { plan: null, lessons: [], items: [], errors: [], message: '' };
    if (!b || b.kind === 'pause') return out;
    var fait = mode !== 'annuler';
    if (!!b.done === fait) { out.deja = true; return out; }
    var t = ctx.now, fin = finSoiree(p), prem = premiereAFaire(p);
    var avance = fait && !!ctx.aujourdhui && !!prem && prem.id === b.id && fin != null && t < fin;
    var res = ctx.results || {}, reel = null, suite = null, accompli = null;
    // Pendant une pause, la tâche mise en pause s'arrête à l'heure de la pause et la suite attend la fin de la pause.
    var pz = p.pause ? findId(p.blocks, p.pause.id) : null, depuis = pz ? Math.max(t, hm(pz.end)) : t;
    if (fait) {
      if (pz && p.pause.bloc === b.id) {
        if (b.debut0) b.start = b.debut0;
        b.end = p.pause.de; reel = b.travailAvant || 0; p.pause.bloc = null;
      } else if (avance && hm(b.start) <= t) { reel = t - hm(b.start) + (b.travailAvant || 0); b.end = fmtHM(t); }
      b.done = true; b.doneAt = ctx.nowIso || null;
      if (ctx.via) b.doneVia = ctx.via;
      if (ctx.par) b.doneBy = ctx.par;
      if (reel != null) b.reel = reel;
      delete b.hors;
      // le morceau mis de côté (« Ne rentre plus ce soir ») part avec la tâche : elle est faite, ou sa suite le remplace
      p.blocks = p.blocks.filter(function (x) { return !(x.resteDe === b.id && !x.done); });
      if (mode === 'pasfini') {
        b.pasFini = true;
        var pm = b.minutesPrevues != null ? b.minutesPrevues : (b.minutes || 0), sp = reel != null ? reel : pm, lsn = b.lessons || [], avecSeances = /^(j0|sr|colle|ds|interro)$/.test(b.kind) && lsn.length;
        var errs = b.kind === 'err' ? (b.refs || []) : [], restL = [], restE = [], r = 0;
        if (avecSeances) { restL = lsn.filter(function (l) { return !res[l.id] || res[l.id] === 'skip'; }); if (restL.length) r = clamp(up5(pm * restL.length / lsn.length), 10, Math.max(10, pm)); }
        else if (errs.length) { restE = errs.filter(function (e) { return !res[e] || res[e] === 'skip'; }); if (restE.length) r = clamp(up5(pm * restE.length / errs.length), 10, Math.max(10, pm)); }
        else r = sp < pm ? Math.max(10, up5(pm - sp)) : Math.max(15, up5(pm / 2));
        accompli = Math.max(0, pm - r);
        if (r > 0) {
          p.seq = (p.seq || 0) + 1;
          var base = String(b.title || '').replace(/ \(\d+\/\d+\)$/, '').replace(/ \(suite\)$/, '');
          suite = { id: 'n' + p.seq, kind: b.kind, key: String(b.key || b.kind).split('#')[0] + '#suite', subject: b.subject || null, title: base + ' (suite)',
            detail: b.detail || '', refs: errs.length ? restE : (b.refs || []), lessons: avecSeances ? restL : lsn, minutes: r, minMinutes: Math.min(15, r),
            priority: b.priority != null ? b.priority : (PRIO_DEFAUT[b.kind] || 50), splittable: true, done: false };
          if (b.subjects) suite.subjects = b.subjects;
          if (errs.length) suite.errors = (b.errors || []).filter(function (e) { return restE.indexOf(e.id) >= 0; });
          b.suiteId = suite.id;
        }
      }
    }
    var fx = doneEffects(b, fait, ctx.lessons, ctx.items, p.date, cfg, { results: res, errors: ctx.errors, reel: reel, accompli: accompli, pasFini: mode === 'pasfini', ressenti: ctx.ressenti });
    out.lessons = fx.lessons; out.items = fx.items; out.errors = fx.errors;
    if (fait) { if (fx.effet) b.effet = fx.effet; }
    else {
      // Décocher : on revient en arrière (et la fin d'une tâche « pas finie » disparaît si elle n'est pas faite).
      if (b.suiteId) p.blocks = p.blocks.filter(function (x) { return x.id !== b.suiteId || x.done; });
      b.done = false; b.doneAt = null;
      ['pasFini', 'reel', 'effet', 'suiteId', 'doneVia', 'doneBy', 'ressenti'].forEach(function (k) { delete b[k]; });
    }
    if (avance) {
      p = reorganiser(p, { depuis: depuis, cfg: cfg, suite: suite });
      out.message = messageSuite(p, depuis, suite && suite.id, suite && suite.kind, mode === 'pasfini');
      if (pz) out.message = (mode === 'pasfini' ? 'Pas fini, noté.' : '✓ Coché.') + ' Tu es toujours en pause' + (p.pause && p.pause.jusqua ? ' jusqu’à ' + p.pause.jusqua : '') + '.';
    } else if (suite) {
      var f = fin != null ? fmtHM(fin) : b.end;
      p.blocks.push(merge(suite, { start: f, end: f, hors: true, rang: 9999 }));
      out.message = 'Pas fini : la fin attend dans « Ne rentre plus ce soir ».';
    }
    out.plan = p;
    return out;
  }

  // ---------------------------------------------------------------- pause et arrêt (2.12)
  // « Pause » : la tâche en cours garde ce qui est fait et reprendra avec le temps qu'il lui reste ; la suite se décale.
  // ctx : { now (minutes), nowIso, minutes (durée prévue, 0 ou null = sans durée), cfg, par }.
  function pauser(p0, ctx) {
    var cfg = withDefaults(ctx.cfg || {}), p = JSON.parse(JSON.stringify(p0)), t = ctx.now, out = { plan: null, message: '' };
    if (p.pause) { out.deja = true; return out; }
    if (p.arret) return out;
    var d = ctx.minutes > 0 ? Math.round(ctx.minutes) : 0, prov = d || 15;
    var c = premiereAFaire(p);
    if (c && hm(c.start) < t) {
      var fait = t - hm(c.start);
      if (c.minutesPrevues == null) c.minutesPrevues = c.minutes || 0;
      if (!c.debut0) c.debut0 = c.start;
      c.travailAvant = (c.travailAvant || 0) + fait;
      c.minutes = Math.max(5, (c.minutes || 0) - fait);
    }
    p.seq = (p.seq || 0) + 1;
    var id = 'u' + p.seq;
    p.blocks.push({ id: id, kind: 'pause', manuelle: true, long: true, start: fmtHM(t), end: fmtHM(t + prov), minutes: prov, done: false });
    p.pause = { id: id, de: fmtHM(t), jusqua: d ? fmtHM(t + d) : null, bloc: c ? c.id : null, at: ctx.nowIso || null, par: ctx.par || null };
    p = reorganiser(p, { depuis: t + prov, cfg: cfg });
    var cc = c ? findId(p.blocks, c.id) : null;
    out.message = 'Pause' + (d ? ' jusqu’à ' + fmtHM(t + d) : '') + '.' + (cc ? ' Au retour : ' + cc.title + (cc.travailAvant ? ', il en reste ' + fmtDur(cc.minutes) : '') + '.' : '');
    out.plan = p;
    return out;
  }
  // « Je reprends » : la pause s'arrête maintenant, la suite repart de maintenant dans le même ordre.
  function reprendre(p0, ctx) {
    var cfg = withDefaults(ctx.cfg || {}), p = JSON.parse(JSON.stringify(p0)), t = ctx.now, out = { plan: null, message: '' };
    if (!p.pause) { out.deja = true; return out; }
    var de = hm(p.pause.de), f = Math.max(t, de), pz = findId(p.blocks, p.pause.id);
    if (pz) { pz.end = fmtHM(f); pz.minutes = f - de; pz.fini = true; }
    p.blocks = p.blocks.filter(function (b) { return !(b.kind === 'pause' && b.manuelle && b.fini && !b.minutes); });
    delete p.pause;
    p = reorganiser(p, { depuis: t, cfg: cfg });
    var c = premiereAFaire(p);
    out.message = c ? 'C’est reparti : ' + c.title + ', jusqu’à ' + c.end + '.' : 'Plus rien de prévu ce soir.';
    out.plan = p;
    return out;
  }
  // « J'arrête pour ce soir » : ce qui n'est pas coché sort de la soirée (les devoirs, révisions et erreurs reviennent
  // les jours suivants) ; plus de notification ni de créneau dans l'agenda. « Je commence » refait la soirée.
  function arreter(p0, ctx) {
    var p = JSON.parse(JSON.stringify(p0)), t = ctx.now, out = { plan: null, message: '' };
    if (p.arret) { out.deja = true; return out; }
    if (p.pause) {
      var de = hm(p.pause.de), pz = findId(p.blocks, p.pause.id);
      if (pz) { pz.end = fmtHM(Math.max(t, de)); pz.minutes = Math.max(0, t - de); pz.fini = true; }
      delete p.pause;
    }
    p.blocks = (p.blocks || []).filter(function (b) { return b.kind !== 'pause' || b.fini || hm(b.end) <= t; });
    var n = 0;
    p.blocks.forEach(function (b) {
      if (b.kind === 'pause' || b.done || b.hors) return;
      b.hors = true; b.horsRaison = 'arret'; n++;
      delete b.limite; delete b.limitePour;
    });
    p.arret = fmtHM(t);
    p.arretAt = ctx.nowIso || null;
    if (ctx.par) p.arretPar = ctx.par;
    p.minutes = p.blocks.filter(function (b) { return b.kind !== 'pause' && !b.hors; }).reduce(function (a, b) { return a + (b.minutes || 0); }, 0);
    out.message = 'Soirée terminée à ' + p.arret + '.' + (n ? ' Ce qui reste revient les jours suivants.' : '');
    out.plan = p;
    return out;
  }

  // ---------------------------------------------------------------- plan du jour
  function plan(input) {
    var cfg = withDefaults(input.cfg), D = input.date;
    var ft = freeTime(D, input, cfg), info = ft.info;
    var built = buildCandidates(D, info, input, cfg);
    var doneKeys = input.doneKeys || [];
    if (doneKeys.length) built.candidates = built.candidates.filter(function (c) { return doneKeys.indexOf(c.key) < 0; });
    // Recalcul : seulement ce qui restait à faire dans le plan (durée prévue au plus), plus ce qui est devenu urgent.
    var reste = input.reste;
    if (reste) {
      built.candidates = built.candidates.filter(function (c) { return reste[c.key] > 0 || c.priority >= 90; }).map(function (c) {
        if (!(reste[c.key] > 0) || reste[c.key] >= c.minutes) return c;
        return merge(c, { minutes: reste[c.key], minMinutes: Math.min(c.minMinutes || 10, reste[c.key]) });
      });
      // Une tâche du plan que le moteur ne repropose plus telle quelle (exercices d'une autre matière…) revient comme elle était.
      var have = {};
      built.candidates.forEach(function (c) { have[c.key] = 1; });
      revenants(input.anciens || [], reste, have, input.items || []).forEach(function (c) { built.candidates.push(c); });
    }
    if (input.minimal) built.candidates = minimalCandidates(built.candidates, cfg);
    var fill = input.minimal ? 1 : input.fill != null ? input.fill : cfg.fill;
    var res = allocate(ft.free, built.candidates, cfg, fill, input.dejaTravaille || 0);
    var n = 0, rang = 0;
    var blocks = res.blocks.map(function (b) {
      var o = { id: b.kind === 'pause' ? 'p' + (++n) : 'b' + (++n), kind: b.kind, start: fmtHM(b.start), end: fmtHM(b.end), minutes: b.minutes, done: false };
      if (b.kind !== 'pause' && b.priority != null) o.priority = b.priority;
      if (b.kind !== 'pause') o.rang = ++rang;
      if (b.long) o.long = true;
      if (b.kind !== 'pause') {
        o.key = b.key + (b.part ? '#' + b.part : '');
        o.subject = b.subject || null;
        o.title = b.title + (b.parts ? ' (' + b.part + '/' + b.parts + ')' : '');
        o.detail = b.detail || '';
        o.refs = b.refs || [];
        o.lessons = b.lessons || [];
        if (b.partial) o.partial = true;
        if (b.subjects && b.subjects.length) o.subjects = b.subjects;
        if (b.errors && b.errors.length) o.errors = b.errors;
        if (b.avant) o.avant = b.avant;
        if (b.apres) o.apres = b.apres;
      }
      return o;
    });
    var parBase = {};
    blocks.forEach(function (o) { if (o.kind !== 'pause') { var k = o.key.split('#')[0]; (parBase[k] = parBase[k] || []).push(o); } });
    Object.keys(parBase).forEach(function (k) {
      var l = parBase[k];
      if (l.length < 2) return;
      l.forEach(function (o, i) { o.key = k + '#' + (i + 1); o.title = o.title.replace(/ \(\d+\/\d+\)$/, '') + ' (' + (i + 1) + '/' + l.length + ')'; });
    });
    var vus = {};
    blocks.forEach(function (o) {
      if (o.kind !== 'colle' && o.kind !== 'ds') return;
      o.lessons = (o.lessons || []).filter(function (l) { if (vus[l.id]) return false; vus[l.id] = 1; return true; });
    });
    var notes = built.notes.slice();
    var lost = res.overflow.filter(function (c) { return c.minutes >= 10 && (reste || (c.kind !== 'td' && c.kind !== 'lang' && !(c.kind === 'todo' && c.priority < 90) && !(c.kind === 'dm' && c.partial))); });
    lost = lost.filter(function (c, i) { return lost.findIndex ? lost.findIndex(function (x) { return x.key === c.key; }) === i : true; });
    lost.filter(function (c) { return c.avant; }).forEach(function (c) { notes.push('Pas de temps libre avant ' + hText(c.avant) + ' pour « ' + c.title + ' » : fais-le dès que tu peux.'); });
    lost = lost.filter(function (c) { return !c.avant; });
    var work = blocks.filter(function (b) { return b.kind !== 'pause'; });
    var freeMin = ft.free.reduce(function (a, f) { return a + f[1] - f[0]; }, 0);
    var usedMin = blocks.reduce(function (a, b) { return a + b.minutes; }, 0);
    var parMarge = !reste && lost.length && freeMin - usedMin >= Math.min.apply(null, lost.map(function (c) { return c.minutes; }));
    if (lost.length) notes.push((reste ? 'Retiré faute de temps : ' : parMarge ? 'Reporté pour te laisser du temps libre : ' : 'Pas assez de temps aujourd’hui pour : ') + lost.map(function (c) { return c.title + ' (' + fmtDur(c.minutes) + ')'; }).join(', ') + '.');
    if (!ft.free.length && info.windows.length) notes.push('Aucun créneau libre aujourd’hui dans tes horaires de travail.');
    if (input.minimal) notes.unshift('Plan minimal : seulement l’essentiel de ce soir. Le reste attend demain.');
    poserLimites(blocks, ft.free, cfg);
    var cl = info.cours ? classesOn(info.wd, cfg) : [];
    var finCours = cl.reduce(function (m, c) { var e = c.end || c.start; return e > m ? e : m; }, '');
    return {
      v: VERSION, date: D, day: info.type, dayLabel: info.label, minimal: !!input.minimal, marge: Math.max(0, freeMin - usedMin),
      windows: info.windows.map(function (w) { return [fmtHM(w[0]), fmtHM(w[1])]; }),
      free: ft.free.map(function (w) { return [fmtHM(w[0]), fmtHM(w[1])]; }),
      blocks: blocks, notes: notes, postponed: built.postponed,
      minutes: work.reduce(function (a, b) { return a + b.minutes; }, 0),
      overflow: lost.map(function (c) { return { key: c.key, title: c.title, minutes: c.minutes }; }),
      finCours: finCours || null,
      coursDuJour: cl.map(function (c) { return (cfg.subjects[c.s] || cfg.subjects.autre).label; }).filter(function (x, i, a) { return a.indexOf(x) === i; })
    };
  }

  // ---------------------------------------------------------------- sorties
  function shortTitle(b, cfg) {
    cfg = withDefaults(cfg);
    var s = b.subject ? label(cfg, b.subject) : '';
    switch (b.kind) {
      case 'j0': return 'Cours du jour' + (s && b.subject !== 'autre' ? ' · ' + (b.subject === 'tipe' ? s : s.toLowerCase()) : '');
      case 'colle': return 'Prépa colle ' + s.toLowerCase();
      case 'ds': return 'Révision DS ' + s.toLowerCase();
      case 'sr': return 'Révisions ' + (s && b.subject !== 'autre' ? (b.subject === 'tipe' ? s : s.toLowerCase()) + ' ' : '') + '(' + ((b.lessons || []).length || '…') + ')';
      case 'err': return 'Erreurs ' + (s && b.subject !== 'autre' ? s.toLowerCase() + ' ' : '') + '(' + ((b.refs || []).length || '…') + ')';
      case 'td': return 'Exos ' + s.toLowerCase();
      default: return trunc(b.title, 40);
    }
  }
  function summaryText(p, cfg) {
    var work = (p.blocks || []).filter(function (b) { return b.kind !== 'pause'; });
    var head = work.length
      ? work.slice(0, 6).map(function (b) { return b.start + ' ' + shortTitle(b, cfg); }).join(' · ')
      : 'Rien de prévu aujourd’hui';
    return head + ((p.notes || []).length ? ' — ' + p.notes.slice(0, 2).join(' ') : '');
  }
  function calendarEvents(p, cfg) {
    cfg = withDefaults(cfg);
    return (p.blocks || []).filter(function (b) { return b.kind !== 'pause' && !b.hors; }).map(function (b) {
      var lines = (b.lessons || []).map(function (l) { return '• ' + label(cfg, l.subject) + ' — ' + l.label + ' (' + l.stage + ')'; });
      return {
        blockId: b.id, key: b.key,
        summary: (b.done ? (cfg.calendar.done || '✓ ') : '') + cfg.calendar.prefix + shortTitle(b, cfg),
        startTime: p.date + 'T' + b.start + ':00', endTime: p.date + 'T' + b.end + ':00',
        colorId: calendarColor(b.subject, cfg),
        description: b.title + '\n' + (b.detail || '') + (lines.length ? '\n\n' + lines.join('\n') : '') + '\n\n[vanna] ' + p.date + ' ' + b.id
      };
    });
  }

  function calendarColor(subject, cfg) {
    var c = (cfg.calendar && cfg.calendar.colors) || DEFAULT_CFG.calendar.colors;
    return c[subject] || c.autre || '2';
  }
  // Couleur d'un événement du lycée (colloscope) : les colles à part, le reste en gris. null si ce n'est pas un cours.
  function schoolColor(e, cfg) {
    cfg = withDefaults(cfg);
    if (isVannaEvent(e) || !isSchoolEvent(e)) return null;
    return isColle(e) ? cfg.calendar.colors.colle : cfg.calendar.colors.lycee;
  }

  function reminderArgs(cfg) {
    cfg = withDefaults(cfg);
    if (cfg.calendar.reminders === false) return { useDefaultReminders: false };
    return { overrideReminders: [{ method: 'popup', minutes: cfg.calendar.reminderMin || 0 }] };
  }

  return {
    VERSION: VERSION, DEFAULT_CFG: DEFAULT_CFG, withDefaults: withDefaults, merge: merge,
    plan: plan, dayInfo: dayInfo, freeTime: freeTime, buildCandidates: buildCandidates,
    reviewLesson: reviewLesson, classesOn: classesOn, newLesson: newLesson, newReserve: newReserve, stageLabel: stageLabel, lessonLabel: lessonLabel, bilanSemaine: bilanSemaine, bilanPhrase: bilanPhrase,
    normalizeEvent: normalizeEvent, isVannaEvent: isVannaEvent, isColle: isColle, colleTeacher: colleTeacher, subjectOf: subjectOf,
    summaryText: summaryText, shortTitle: shortTitle, calendarEvents: calendarEvents, programmeFor: programmeFor,
    terminer: terminer, pauser: pauser, reprendre: reprendre, arreter: arreter, reorganiser: reorganiser, apercu: apercu, enCours: enCours, premiereAFaire: premiereAFaire, travailContinu: travailContinu,
    finSoiree: finSoiree, heureLimite: heureLimite, OBLIGATOIRE: OBLIGATOIRE,
    vannaMark: vannaMark, doneEffects: doneEffects, reminderArgs: reminderArgs, calendarColor: calendarColor, schoolColor: schoolColor,
    isSchoolEvent: isSchoolEvent, newError: newError, reviewError: reviewError, errorLabel: errorLabel, ERR_TYPES: ERR_TYPES,
    addDays: addDays, diffDays: diffDays, weekday: weekday, weekStart: weekStart, fmtDay: fmtDay, relDay: relDay,
    hm: hm, fmtHM: fmtHM, fmtDur: fmtDur, parisLocal: parisLocal, parisNow: parisNow, publicHoliday: publicHoliday,
    label: label, withDe: withDe, trunc: trunc
  };
});
