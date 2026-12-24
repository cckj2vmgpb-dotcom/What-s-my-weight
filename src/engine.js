/* Progression engine: pure functions, no DOM. */
/*
 * Goal settings. Where the 2026 ACSM Position Stand (Currier et al., Med Sci Sports Exerc 58(4):851-872)
 * gives a recommendation it is followed; `acsm` notes say which parts come from the paper.
 * Paper: effort near failure is not needed (target 2-3 reps in reserve = effort 2-3 here),
 * at least 2 sets per exercise, at least 2 sessions a week.
 */
const MODES = {
  performance: {
    label: 'Performance', short: 'Fast reps at moderate loads',
    desc: 'Power and athletic quality. 30–70% of your max moved as fast as possible, about 5 sets per movement (push, pull, squat, hinge), far from failure.',
    comp: { rep: [3, 5], sets: 5, rest: '2–3 min' }, iso: { rep: [8, 12], sets: 2, rest: '1.5–2 min' },
    effort: [1, 2], vol: [6, 12], power: true,
    acsm: 'Power: loads of 30–70% 1RM, low-to-moderate volume (reps × sets ≤ 24), fast concentric phase, Olympic-style lifts help.'
  },
  strength: {
    label: 'Build strength', short: 'Heavy, 2–3 sets, lifts first',
    desc: 'Maximal strength. Heavy loads (80%+ of your max, 3–6 reps), 2–3 sets per exercise, main lifts at the start of the session, 2–3 reps left in the tank.',
    comp: { rep: [3, 6], sets: 3, rest: '2–4 min' }, iso: { rep: [6, 10], sets: 2, rest: '1.5–2 min' },
    effort: [2, 3], vol: [6, 12], tip: 'Use a full range of motion: it builds more strength than partial reps.',
    acsm: 'Strength: ≥80% 1RM (more is better), 2–3 sets per exercise, full range of motion, at the beginning of the session, ≥2 sessions per week.'
  },
  hypertrophy: {
    label: 'Build muscle', short: '10–20 weekly sets per muscle',
    desc: 'Muscle growth. Weekly volume matters most: 10–20 sets per muscle. Reps 6–15 (any load works when effort is high), 2–3 reps left, controlled lowering.',
    comp: { rep: [6, 10], sets: 3, rest: '2–3 min' }, iso: { rep: [10, 15], sets: 3, rest: '1–2 min' },
    effort: [2, 3], vol: [10, 20], tip: 'Lower the weight under control (2–3 s); the lowering phase drives growth.',
    acsm: 'Hypertrophy: ≥10 sets per muscle per week (benefit levels off around 18–20), eccentric overload helps; load, failure, frequency and order matter little.'
  },
  maintain: {
    label: 'Maintain muscle', short: 'Minimum effective dose',
    desc: 'Keep what you have with a small dose: 2 sets per exercise, load kept heavy, 2–3 reps left. Load only goes up when it feels easy.',
    comp: { rep: [5, 8], sets: 2, rest: '2–3 min' }, iso: { rep: [8, 12], sets: 2, rest: '1.5–2 min' },
    effort: [2, 3], vol: [4, 8],
    acsm: 'Maintenance: the paper notes that minimal doses still bring real benefits and recommends at least 2 sets per exercise; exact maintenance doses are not defined.'
  },
  endurance: {
    label: 'Muscular endurance', short: 'High reps, short rests',
    desc: 'Muscular endurance. 15–25 reps with short rests; progress mostly by adding reps, then load.',
    comp: { rep: [12, 20], sets: 3, rest: '45–90 s' }, iso: { rep: [15, 25], sets: 3, rest: '30–60 s' },
    effort: [2, 3], vol: [8, 16],
    acsm: 'Endurance: the paper found too little evidence to recommend specific settings, so these follow common practice.'
  }
};

/* Rep zones rotated each time an exercise is trained when "Vary my sessions" is on. */
const UNDULATE = {
  strength: { comp: [{ label: 'Heavy', rep: [3, 5] }, { label: 'Moderate', rep: [6, 8] }], iso: [{ label: 'Heavy', rep: [6, 8] }, { label: 'Moderate', rep: [10, 12] }] },
  /* Performance: alternate the fast power day with a heavy strength day (periodized beats non-periodized for 1RM in trained lifters: Moesgaard et al. 2022). */
  performance: { comp: [{ label: 'Fast', rep: [3, 5] }, { label: 'Heavy', rep: [2, 4] }] },
  hypertrophy: { comp: [{ label: 'Heavy', rep: [5, 7] }, { label: 'Moderate', rep: [8, 10] }, { label: 'Light', rep: [12, 15] }], iso: [{ label: 'Heavy', rep: [8, 10] }, { label: 'Moderate', rep: [12, 15] }, { label: 'Light', rep: [15, 20] }] }
};

const EFFORT = [
  null,
  { n: 1, label: 'Very easy', rir: 5, hint: '5+ reps left' },
  { n: 2, label: 'Easy', rir: 3.5, hint: '3–4 reps left' },
  { n: 3, label: 'Solid', rir: 2, hint: 'about 2 left' },
  { n: 4, label: 'Hard', rir: 1, hint: '1 rep left' },
  { n: 5, label: 'Max', rir: 0, hint: 'nothing left' }
];

const EXP = {
  beginner: { label: 'Under 1 year', deloadWeeks: 10, extraSet: 0 },
  intermediate: { label: '1–3 years', deloadWeeks: 6, extraSet: 0 },
  advanced: { label: '3+ years', deloadWeeks: 5, extraSet: 1 }
};

const EQUIP_INC = { barbell: null, dumbbell: 2, machine: 5, cable: 2.5, kettlebell: 4, bodyweight: 2.5 };

function incFor(ex, profile) {
  if (ex.inc > 0) return +ex.inc;
  /* Two dumbbells: the total goes up by both steps. */
  if (ex.equip === 'dumbbell' && !ex.one) return EQUIP_INC.dumbbell * 2;
  const d = EQUIP_INC[ex.equip];
  return d == null ? (+profile.inc || 2.5) : d;
}

/* Local-date helpers: dates are 'YYYY-MM-DD' in the user's time zone. */
function parseD(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
function fmtD(dt) { return dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0'); }
function daysBetween(a, b) { return Math.round((parseD(b) - parseD(a)) / 864e5); }
function addDays(s, n) { const d = parseD(s); d.setDate(d.getDate() + n); return fmtD(d); }

/* Epley estimate of 1-rep max, counting reps left in reserve as reps you could have done. */
function e1rm(w, r, effort) {
  if (!(w > 0) || !(r > 0)) return 0;
  const rir = EFFORT[effort || 3].rir;
  const reps = r + rir;
  return reps <= 1 ? w : w * (1 + reps / 30);
}
/*
 * The max of an exercise once a single rep has been recorded, decided at the heaviest weight recorded:
 * only singles there -> real max, that weight, whatever the effort rating;
 * any set of 2+ reps there -> estimated from that weight, until a heavier single is recorded.
 * Null while no single is recorded at all (the max is then estimated from the sessions).
 * A number typed in under Benchmark lifts counts like a logged set.
 * body: body weight for bodyweight lifts, where w and v are added kg. Returns {real, v, w, r, date, typed}.
 */
const MAX_DAYS = 56;
function maxState(hist, base, body) {
  const typed = base && base.auto ? base.typed : base;
  const all = (hist || []).flatMap(h => (h.sets || []).map(x => ({ w: +x.w || 0, r: +x.r || 0, date: h.date, rir: EFFORT[h.effort || 3].rir })));
  if (typed && typed.w > 0) all.push({ w: +typed.w, r: +typed.r, date: typed.date, rir: 0, typed: true });
  const ok = all.filter(x => x.w > 0 && x.r > 0);
  if (!ok.some(x => x.r === 1)) return null;
  const w = Math.max(...ok.map(x => x.w)), top = ok.filter(x => x.w === w), multi = top.filter(x => x.r > 1);
  if (!multi.length) return { ...top.reduce((a, x) => x.date > a.date ? x : a), real: true, v: w };
  const est = x => ((body || 0) + w) * (1 + (x.r + x.rir) / 30) - (body || 0);
  const x = multi.reduce((a, y) => est(y) > est(a) ? y : a);
  return { ...x, real: false, v: est(x) };
}
/* For planning: the real max in kg if it was lifted in the last 8 weeks, otherwise 0 (plan from the recent estimate). */
function planMax(hist, base, today) {
  const m = maxState(hist, base);
  return m && m.real && daysBetween(m.date, today) <= MAX_DAYS ? m.w : 0;
}
/* Heaviest weight lifted up to each session, oldest first, as [{date, v}]. */
function maxSoFar(hist) {
  let v = 0;
  return (hist || []).slice().reverse().map(h => ({ date: h.date, v: v = Math.max(v, ...(h.sets || []).filter(x => x.r > 0).map(x => +x.w || 0)) }));
}
/* Weight you can lift for `reps` with `rir` in reserve, given an e1RM. */
function loadFor(e1, reps, rir) { return e1 / (1 + (reps + rir) / 30); }

function roundW(w, inc, dir) {
  if (!(w > 0)) return 0;
  const q = w / inc;
  const r = dir === 'down' ? Math.floor(q + 1e-9) : dir === 'up' ? Math.ceil(q - 1e-9) : Math.round(q);
  return Math.max(0, +(r * inc).toFixed(2));
}

/* Summarise one logged exercise entry. e1: max, where a single counts as lifted and never lowers the estimate of longer sets at that weight. score: effort-adjusted, only for comparing sessions. */
function summarize(entry) {
  const sets = (entry.sets || []).filter(s => s.r > 0);
  if (!sets.length) return null;
  const top = Math.max(...sets.map(s => +s.w || 0));
  const topSets = sets.filter(s => (+s.w || 0) === top);
  const minR = Math.min(...topSets.map(s => s.r));
  const maxR = Math.max(...sets.map(s => s.r));
  const multi = topSets.map(s => s.r).filter(r => r > 1);
  const effort = entry.effort || 3;
  return { top, minR, maxR, n: sets.length, effort, e1: multi.length ? e1rm(top, Math.min(...multi), effort) : top, score: e1rm(top, minR, effort), reps: sets.reduce((a, s) => a + s.r, 0) };
}

function targetRir(mode) { const [lo, hi] = MODES[mode].effort; return EFFORT[Math.round((lo + hi) / 2)].rir; }

/*
 * Suggest the next session for one exercise.
 * hist: newest first, [{date, sets:[{w,r}], effort}]
 * opts: {today, readiness:'low'|'ok'|'high', deload:bool}
 */
function suggest(ex, hist, profile, opts) {
  if (isJump(ex)) return jumpPlan(ex, hist, profile, opts);
  const mode = MODES[profile.mode] ? profile.mode : 'hypertrophy';
  const M = MODES[mode];
  const kind = ex.comp ? 'comp' : 'iso';
  const allValid = (hist || []).map(h => ({ ...h, s: summarize(h) })).filter(h => h.s);
  /* Optional undulating periodization: rotate rep zones from session to session (Zhang et al. 2026). */
  const Z = (profile.undulate || (M.power && opts.zone != null)) && (!(ex.equip === 'bodyweight') || (M.power && kind === 'comp')) ? (UNDULATE[mode] || {})[kind] : null;
  const zi = Z ? (M.power && opts.zone != null ? opts.zone : allValid.length % Z.length) : null;
  const R = Z ? Z[zi].rep.slice() : M[kind].rep.slice();
  const exp = EXP[profile.exp] || EXP.intermediate;
  let sets = M[kind].sets + (ex.comp && mode === 'hypertrophy' ? exp.extraSet : 0);
  /* Performance sessions share about 5 sets per movement between their lifts (see budgetSets). */
  if (M.power && kind === 'comp' && opts.sets > 0) sets = Math.min(sets, opts.sets);
  const [lo, hi] = M.effort;
  const inc = incFor(ex, profile);
  const bw = ex.equip === 'bodyweight';
  const why = [];
  const flags = [];
  const out = { sets, reps: R[0], range: R, weight: null, rest: M[kind].rest, why, flags, inc, bw, zone: zi, zoneLabel: Z ? Z[zi].label : '' };
  if (Z && M.power) why.push(Z[zi].label === 'Heavy'
    ? 'Heavy day: a few heavy reps at about 80% of your max build the strength that fast lifts draw on.'
    : `Fast day: ${ex.equip === 'bodyweight' ? 'body weight only' : 'moderate loads'}, moved as fast as possible.`);
  else if (Z) why.push(`Undulating plan: today is a ${Z[zi].label.toLowerCase()} day for this lift (${R[0]}–${R[1]} reps). Rotating heavy and lighter sessions works as well as steady progression for strength and power.`);

  const sameZone = Z ? allValid.filter(h => h.zone === zi && daysBetween(h.date, opts.today) <= 42) : [];
  const valid = Z && sameZone.length ? [...sameZone, ...allValid.filter(h => !sameZone.includes(h))].sort((a, b) => (b.zone === zi) - (a.zone === zi) || b.date.localeCompare(a.date)) : allValid;
  const base = ex.base || (valid.length ? null : opts.derived);
  const useBase = base && (bw ? base.maxReps > 0 : base.e1 > 0) && (!allValid.length || base.date > allValid[0].date);
  if (useBase) {
    const rir = targetRir(mode);
    const BW = +profile.bw || 0;
    if (bw && M.power && kind === 'comp') {
      out.weight = 0; out.reps = R[0];
      why.push(base.derived ? `Estimated from your ${base.src}: about ${base.maxReps} reps max here.` : `Based on your estimate${base.w > 0 ? ` of BW+${fmt1(base.w)} kg × ${base.r}` : ` of ${base.maxReps} reps max`}.`);
    } else if (bw && base.w > 0 && !base.derived) {
      /* Weighted bodyweight estimate (e.g. BW+20 kg x 5): keep training with added load. */
      out.reps = Math.round((R[0] + R[1]) / 2);
      let add = base.w;
      if (BW) add = roundW(loadFor(BW * (1 + base.maxReps / 30) * 0.95, out.reps, rir) - BW, inc, 'down');
      else out.reps = Math.max(1, Math.min(out.reps, base.r - Math.round(rir)));
      if (add > 0) {
        out.weight = add;
        why.push(`Based on your best of BW+${fmt1(base.w)} kg × ${base.r}: +${fmt1(add)} kg for ${out.reps} reps leaves reps in the tank.${BW ? '' : ' Add your body weight in Profile for a more precise number.'}`);
      } else {
        out.weight = 0;
        out.reps = Math.max(1, Math.round(base.maxReps * 0.6));
        why.push(`At this rep range your best of BW+${fmt1(base.w)} kg × ${base.r} works out to bodyweight only, about ${out.reps} reps per set.`);
      }
    } else if (bw) {
      const f = { performance: 0.5, strength: 0.65, hypertrophy: 0.7, maintain: 0.65, endurance: 0.75 }[mode];
      out.reps = Math.max(1, Math.round(base.maxReps * f));
      out.weight = 0;
      why.push(`${base.derived ? `Estimated from your ${base.src}: about ${base.maxReps} reps max here, so` : `Based on your max of ${base.maxReps} reps:`} about ${Math.round(f * 100)}% of that per set, leaving reps in the tank.`);
    } else {
      out.reps = Math.round((R[0] + R[1]) / 2);
      out.weight = roundW(loadFor(base.e1 * (base.derived ? 0.9 : 0.95), out.reps, rir), inc, 'down');
      if (base.derived) why.push(`Estimated from your ${base.src}: this exercise is typically about ${Math.round(base.ratio * 100)}% of ${base.via ? `a ${base.via}, which your ${base.src} also predicts` : 'it'}${ex.equip === 'dumbbell' ? (ex.one ? ' (one dumbbell)' : ' (both dumbbells together)') : ''}, so roughly ${fmt1(base.e1)} kg max here. Starting about 10% lighter because these ratios vary from person to person.`);
      else why.push(`Based on your ${base.r === 1 ? '' : 'estimated '}max of ${fmt1(base.e1)} kg${base.r > 1 ? ` (from ${fmt1(base.w)} kg × ${base.r})` : ''}. The first session starts about 5% conservative.`);
    }
    why.push(valid.length ? 'You entered this estimate after your last log, so it replaces your history for today.' : 'After you log this, your real sessions take over the planning.');
    flags.push('base');
    applyPower(out, [], ex, opts, M, inc, kind, profile);
    return finish(out, opts, M, ex, inc);
  }
  if (!valid.length) {
    out.reps = Math.round((R[0] + R[1]) / 2);
    out.weight = bw ? 0 : null;
    why.push(bw
      ? `First time logging this. Do ${out.reps} clean reps per set, or as many as you can, and rate how hard it was.`
      : `No history yet. Add your benchmark lifts in Profile, or your max for this exercise below, to get a weight. Or pick one you could lift for about ${out.reps + 2} reps, do ${out.reps}, and rate it.`);
    flags.push('new');
    return finish(out, opts, M, ex, inc);
  }

  const last = valid[0].s;
  const days = daysBetween(allValid[0].date, opts.today);
  const rir = targetRir(mode);
  const lastTxt = `Last time (${days === 0 ? 'today' : days === 1 ? 'yesterday' : days + ' days ago'}): ${last.n} sets, best ${fmtSet(last.top, last.minR, bw)}, effort ${last.effort}/5.`;
  why.push(lastTxt);

  let w = last.top;
  let reps;

  /* Performance mode, bodyweight compound lifts (pull-ups, dips, push-ups...): fast and heavy days set by applyPower. */
  if (bw && M.power && kind === 'comp') {
    out.weight = last.top; out.reps = R[0];
    applyPower(out, valid, ex, opts, M, inc, kind, profile);
    applyGap(out, days, last, why, flags, inc, allValid[0].s.effort);
    out.e1 = last.e1;
    return finish(out, opts, M, ex, inc, valid);
  }
  /* Bodyweight with no added load: progress on reps, then add load. */
  if (bw && last.top === 0) {
    const repCap = mode === 'endurance' ? Infinity : R[1] + 4;
    if (last.effort > hi) { reps = last.minR; why.push('That was maximal, so match those reps before adding more.'); }
    else {
      const add = last.effort < lo ? 2 : 1;
      reps = last.minR + add;
      out.progIdx = why.length; why.push(`Effort was ${last.effort < lo ? 'low' : 'on target'}, so aim for +${add} rep${add > 1 ? 's' : ''} per set.`);
    }
    if (last.minR >= R[1] && last.minR < repCap && last.effort <= hi) why.push(`You can add weight any time (vest, belt or a dumbbell): log it under Added kg and the plan switches to weighted sets.`);
    if (last.minR >= repCap && last.effort <= hi) {
      w = inc; reps = R[1];
      why.push(`You are well past ${R[1]} reps, which drifts away from your goal. Add ${inc} kg (vest or belt) or switch to a harder variation.`);
      flags.push('up');
    }
    out.weight = w; out.reps = reps;
    applyGap(out, days, last, why, flags, inc);
    out.e1 = 0;
    return finish(out, opts, M, ex, inc, valid);
  }

  const powerComp = M.power && kind === 'comp' && last.e1 > 0;
  const inZone = powerComp ? true : Z && !sameZone.length ? false : last.minR >= R[0] - 2 && last.minR <= R[1] + 3;

  if (powerComp) {
    reps = R[0];
  } else if (!inZone) {
    /* Different rep zone last time (new mode): convert through estimated 1RM. */
    reps = Math.round((R[0] + R[1]) / 2);
    const am = planMax(allValid, ex.base, opts.today);
    const body = bw ? +profile.bw || 0 : 0;  /* weighted bodyweight lifts: the body is part of the load */
    const real = am && (!bw || body), mx = real ? am : last.e1;
    w = roundW(real ? loadFor(body + mx, reps, rir) - body : loadFor(mx, reps, rir), inc, 'down');
    why.push(`Your rep range changed, so the weight is converted from your ${real ? '' : 'estimated '}max of ${bw ? '+' : ''}${fmt1(mx)} kg.`);
    flags.push('convert');
  } else if (last.effort >= 5 && last.minR < R[0]) {
    w = roundW(last.top - Math.max(inc, last.top * 0.05), inc, 'down');
    reps = R[0];
    why.push(`You missed the bottom of the ${R[0]}–${R[1]} range at max effort, so drop the weight slightly and build back.`);
    flags.push('down');
  } else if (last.minR < R[0]) {
    reps = R[0];
    why.push(`Reps fell below ${R[0]}. Keep the weight and own the bottom of the range first.`);
    flags.push('hold');
  } else if (last.minR >= R[1] && last.effort <= hi) {
    let jumps = 1;
    if (last.effort < lo && profile.exp !== 'advanced') jumps = 2;
    if (mode === 'maintain' && last.effort > 2) jumps = 0;
    if (jumps) {
      w = last.top + jumps * inc;
      const est = Math.floor(loadToReps(last.e1, w, rir));
      reps = clamp(est, R[0], R[1] - 1);
      out.progIdx = why.length; why.push(`You hit the top of the range (${R[1]}) with effort ${last.effort}/5, so add ${fmt1(jumps * inc)} kg and work back up from ${reps}.`);
      flags.push('up');
    } else {
      reps = last.minR;
      why.push(mode === 'maintain'
        ? 'Maintenance: keep load and reps. Weight only goes up when it feels easy (effort 1–2).'
        : 'Top of the range but it was hard. Repeat it until it feels like a 3, then add weight.');
      flags.push('hold');
    }
  } else if (last.effort > hi) {
    reps = last.minR;
    why.push('That was all-out. Repeat the same reps and weight so recovery can catch up.');
    flags.push('hold');
  } else {
    const add = mode === 'maintain' ? 0 : last.effort < lo ? 2 : 1;
    reps = Math.min(R[1], last.minR + add);
    if (add) out.progIdx = why.length; why.push(add ? `In range with effort ${last.effort}/5: same weight, aim for +${add} rep${add > 1 ? 's' : ''} per set.` : 'Maintenance: same weight and reps.');
    flags.push(add ? 'reps' : 'hold');
  }

  out.weight = w; out.reps = reps;

  /* Plateau check: no e1RM gain over the last 4 exposures while efforts were hard. */
  if (valid.length >= 4 && !flags.includes('convert') && !powerComp) {
    const recent = valid.slice(0, 3).map(h => h.s.score);
    const base = valid[3].s.score;
    const hard = valid.slice(0, 3).every(h => h.s.effort >= 4);
    if (Math.max(...recent) <= base * 1.01 && hard && mode !== 'maintain') {
      out.weight = roundW(last.top * 0.9, inc, 'down');
      out.reps = R[0] + 1;
      dropProg(out);
      why.push('Plateau: no progress over your last 4 sessions at hard effort. Reset about 10% and build back up, or swap to a close variation.' + (profile.undulate ? '' : ' Another option: turn on "Vary my sessions" in Profile. Switching to undulating loads is a common way past a plateau.'));
      flags.push('plateau');
    }
  }

  applyPower(out, valid, ex, opts, M, inc, kind, profile);
  applyGap(out, days, last, why, flags, inc, M.power ? allValid[0].s.effort : 0);
  out.e1 = last.e1;
  return finish(out, opts, M, ex, inc, valid);
}

function applyGap(out, days, last, why, flags, inc, recentEffort) {
  const keepReps = out.bw && out.weight === 0;
  /* Performance mode: after a hard session (effort 4-5), jump height and bar speed can still be
     5-7% down at 48 h (Pareja-Blanco et al. 2019), so allow 72 h before progressing. */
  const bwPower = out.bw && out.flags.includes('power');
  if (days >= 2 && days < 3 && recentEffort >= 4) {
    if (!bwPower) holdAt(out, last, keepReps);
    if (out.sets > 2) out.sets -= 1;
    dropProg(out);
    why.push(`Your last session with this lift was hard (${recentEffort}/5) and was under 72 h ago. Speed takes longer to recover after hard sessions, so today has one set fewer and no progression.`);
    flags.push('recent');
    return;
  }
  if (days < 2) {
    if (!bwPower) holdAt(out, last, keepReps);
    dropProg(out);
    why.push('Trained less than 48 h ago, so no progression today.');
    flags.push('recent');
    return;
  }
  let f = 1, cut = 0, msg = '';
  if (days > 90) { f = 0.75; cut = 1; msg = `${days} days off: restart at about 75% and build back over a few weeks.`; }
  else if (days > 42) { f = 0.85; cut = 1; msg = `${days} days off: start around 85% with one set fewer.`; }
  else if (days > 21) { f = 0.9; msg = `${days} days off: start around 90%. Strength comes back quickly.`; }
  else if (days > 10) {
    holdAt(out, last, keepReps);
    dropProg(out);
    why.push(`${days} days since you did this, so hold instead of progressing.`);
    flags.push('gap');
    return;
  }
  if (f < 1) {
    if (keepReps) out.reps = Math.max(1, Math.round(last.minR * f));
    else { out.weight = roundW(last.top * f, inc, 'down'); out.reps = out.range[0] + 1 > out.range[1] ? out.range[0] : out.range[0] + 1; }
    out.sets = Math.max(2, out.sets - cut);
    dropProg(out);
    why.push(msg);
    flags.push('gap');
  }
}

function finish(out, opts, M, ex, inc) {
  if (opts.deload) {
    out.sets = Math.max(1, Math.ceil(out.sets / 2));
    if (out.weight > 0) out.weight = roundW(out.weight * 0.9, inc, 'down');
    if (out.bw && out.weight === 0) out.reps = Math.max(1, Math.round(out.reps * 0.7));
    dropProg(out);
    out.why.push('Deload week: half the sets, about 10% lighter, stop at effort 2. You come back stronger.');
    out.flags.push('deload');
  } else if (opts.readiness === 'low') {
    if (out.sets > 2) out.sets -= 1;
    if (out.weight > 0) out.weight = roundW(out.weight * 0.95, inc, 'down');
    out.why.push('You feel rough today: one set fewer and about 5% lighter.');
    out.flags.push('low');
  }
  if (M.tip && !opts.deload) out.why.push(M.tip);
  out.target = opts.deload ? 2 : out.target ? out.target : M.effort[0] === M.effort[1] ? M.effort[0] : M.effort[0] + '–' + M.effort[1];
  if (ex.comp && ex.equip === 'barbell' && out.weight >= 40 && !opts.deload) {
    const bar = 20;
    const ws = [0.5, 0.7, 0.85].map(p => roundW(out.weight * p, Math.max(inc, 2.5), 'down')).filter(x => x > bar);
    out.warmup = [bar + ' kg × 8'].concat(ws.map((x, i) => x + ' kg × ' + [5, 3, 1][i]));
  }
  return out;
}

/*
 * Performance mode: keep the estimated max moving. The load stops at 82.5% of the estimate, and easy sets there barely
 * raise it, so weights would stall. When the last two heavy days were both easy (effort 1-2) at that limit, raise the
 * estimate by one weight step; a heavy weight already done easily stays counted as 82.5%. Coaching rule, not from a study.
 * Works on the whole load moved: pass body = body weight for bodyweight lifts.
 */
const HEAVY_TOP = 0.825;
const heavyDays = (valid, today) => valid.filter(h => h.zone === 1 && !h.deload && daysBetween(h.date, today) <= 56);
/* Effort up to 3 is on target for a heavy day, so never go below the last heavy weight after one: returns it, or 0. */
function heavyFloor(valid, today) {
  const h = heavyDays(valid, today)[0];
  return h && h.s.effort <= 3 && h.s.minR >= 3 ? h.s.top : 0;
}
function raiseMax(e1, valid, inc, today, body) {
  const heavy = heavyDays(valid, today).filter(h => !body || h.s.top > 0);
  const easy = h => h.s.effort <= 2 && h.s.minR >= 3;
  let m = Math.max(e1, ...heavy.filter(easy).map(h => (body + h.s.top) / HEAVY_TOP));
  const lim = roundW(m * HEAVY_TOP - body, inc, 'down');
  const raised = lim > 0 && heavy.length >= 2 && heavy.slice(0, 2).every(h => easy(h) && h.s.top >= lim);
  if (raised) m = (body + lim + inc) / HEAVY_TOP;
  return { e1: m, raised };
}
/* How the plan names the max it works from. am: real max in kg (0 = none), e1: the number used after raiseMax. */
function maxTxt(e1, am, unit) {
  if (!am) return `your estimated max (${fmt1(e1)} ${unit})`;
  return e1 > am + 0.01 ? `${fmt1(e1)} ${unit}, a bit above your max of ${fmt1(am)} kg because recent heavy sets were easy` : `your max (${fmt1(am)} ${unit})`;
}
/* Performance mode, compound loaded lifts: prescribe by % of max (ACSM: 30–70% 1RM, reps × sets ≤ 24). */
function applyPower(out, valid, ex, opts, M, inc, kind, profile) {
  if (!M.power || kind !== 'comp') return;
  if (out.bw) return applyPowerBw(out, valid, ex, opts, inc, profile || {});
  const today = opts.today;
  const refs = valid.filter(h => daysBetween(h.date, today) <= 56).map(h => h.s.e1);
  refs.push(ex.base?.e1 || 0, opts.derived?.e1 || 0);
  const am = planMax(valid, ex.base, today);
  const seen = am || Math.max(...refs);
  if (!(seen > 0)) return;
  const { e1, raised } = raiseMax(seen, valid, inc, today, 0);
  const effs = valid.slice(0, 2).map(h => h.s.effort);
  if (out.zoneLabel === 'Heavy') {
    let hp = 0.8;
    if (effs.length === 2 && effs.every(e => e <= 2)) hp = 0.825;
    else if (effs.length && effs[0] >= 4) hp = 0.775;
    out.reps = 3;
    out.sets = Math.min(3, opts.sets || 3);
    const calc = roundW(e1 * hp, inc, 'down'), keep = heavyFloor(valid, today);
    out.weight = Math.max(calc, keep);
    if (keep > calc) hp = keep / e1;
    out.rest = '3–4 min';
    out.target = '2–3';
    dropProg(out);
    out.why.push(`Heavy: ${Math.round(hp * 1000) / 10}% of ${maxTxt(e1, am, 'kg')}, ${out.sets} × 3 with about 2 reps left in each set. Full rest so every set is crisp.${raised ? ` Your last two heavy days were easy at the limit, so ${am ? 'the weight' : 'your estimated max'} goes up one step.` : keep > calc ? ' Same weight as your last heavy day, because it was on target.' : hp > 0.8 ? ' Your last two sessions felt easy, so the load moves up.' : hp < 0.8 ? ' Last time was hard, so it is a bit lighter.' : ''}`);
    out.flags.push('power');
    return;
  }
  let pct = 0.6;
  if (effs.length === 2 && effs.every(e => e <= 1)) pct = 0.67;
  else if (effs.length && effs[0] >= 3) pct = 0.55;
  out.reps = pct >= 0.65 ? 3 : pct >= 0.6 ? 4 : 5;
  out.sets = Math.min(opts.sets || 5, Math.floor(24 / out.reps));
  out.weight = roundW(e1 * pct, inc, 'down');
  dropProg(out);
  out.why.push(`Power: ${Math.round(pct * 100)}% of ${maxTxt(e1, am, 'kg')}, ${out.sets} × ${out.reps} = ${out.sets * out.reps} total reps. Move every rep as fast as you can. End the set as soon as a rep is visibly slower than your first, even before the planned reps: fewer fast reps beat more slow ones, and a short set here doesn't count against you.${pct >= 0.65 ? ' Your last two sessions felt very easy, so the load moves up.' : effs[0] >= 3 ? ' Last time was hard, so it is a bit lighter to keep the reps fast.' : ''}`);
  out.flags.push('power');
}
/* Bodyweight power lifts. Max is estimated on the whole load moved (body weight + added kg).
   Fast day: body weight only, few reps far from failure, since 55-67% of max is usually below body weight.
   Heavy day: added weight so the total is about 80% of max, like the other main lifts. */
function applyPowerBw(out, valid, ex, opts, inc, profile) {
  const today = opts.today, BW = +profile.bw || 0;
  const recent = valid.filter(h => daysBetween(h.date, today) <= 56);
  const mr = [];
  for (const h of recent) {
    const rir = EFFORT[h.s.effort].rir;
    if (h.s.top > 0) { if (BW) mr.push(30 * ((BW + h.s.top) * (1 + (h.s.minR + rir) / 30) / BW - 1)); }
    else mr.push(h.s.maxR + rir);
  }
  if (ex.base?.maxReps) mr.push(ex.base.maxReps);
  if (opts.derived?.maxReps) mr.push(opts.derived.maxReps);
  let maxR = mr.length ? Math.max(...mr) : 0;
  if (!(maxR > 0)) return;
  let raised = false;
  /* Heavy days work from the real max once a weighted single is recorded; fast days count reps, so they keep the rep estimate. */
  const added = BW && out.zoneLabel === 'Heavy' ? planMax(valid, ex.base, today) : 0;
  const am = added ? BW + added : 0;
  if (BW) { const r = raiseMax(am || BW * (1 + maxR / 30), valid, inc, today, BW); maxR = 30 * (r.e1 / BW - 1); raised = r.raised; }
  const effs = valid.slice(0, 2).map(h => h.s.effort);
  const easy = effs.length === 2 && effs.every(e => e <= (out.zoneLabel === 'Heavy' ? 2 : 1));
  const hardLast = effs.length && effs[0] >= (out.zoneLabel === 'Heavy' ? 4 : 3);
  dropProg(out);
  out.flags.push('power');
  if (out.zoneLabel === 'Heavy') {
    out.sets = Math.min(3, opts.sets || 3); out.rest = '3–4 min'; out.target = '2–3';
    if (!BW) {
      const lastAdd = Math.max(0, ...recent.map(h => h.s.top));
      out.weight = lastAdd; out.reps = 3;
      out.why.push(`Heavy: ${out.sets} × 3${lastAdd ? ` at +${fmt1(lastAdd)} kg` : ''} with about 2 reps left in each set. Add your body weight in Profile so the app can set the added weight at about 80% of your max.`);
      return;
    }
    let hp = easy ? 0.825 : hardLast ? 0.775 : 0.8;
    const e1 = BW * (1 + maxR / 30);
    const calc = roundW(e1 * hp - BW, inc, 'down'), keep = heavyFloor(valid, today);
    const add = Math.max(calc, keep);
    if (keep > calc) hp = (BW + keep) / e1;
    if (add > 0) {
      out.weight = add; out.reps = 3;
      out.why.push(`Heavy: body weight + ${fmt1(add)} kg is about ${fmt1(hp * 100)}% of ${maxTxt(e1, am, 'kg in total')}, ${out.sets} × 3 with about 2 reps left. Full rest so every set is crisp.${hardLast ? ' Last time was hard, so it is a bit lighter.' : raised ? ` Your last two heavy days were easy at the limit, so ${am ? 'the weight' : 'your estimated max'} goes up one step.` : keep > calc ? ' Same weight as your last heavy day, because it was on target.' : easy ? ' Your last two heavy days felt easy, so the load moves up.' : ''}`);
    } else {
      out.weight = 0; out.reps = clamp(Math.floor(maxR - 2), 1, 5);
      out.why.push(`Heavy: your body weight alone is already about ${Math.round(BW / e1 * 100)}% of your ${am ? '' : 'estimated '}max, so no added weight yet. ${out.sets} × ${out.reps} with about 2 reps left.`);
    }
    return;
  }
  const f = easy ? 0.5 : hardLast ? 0.35 : 0.42;
  out.weight = 0;
  out.reps = clamp(Math.round(maxR * f), 1, 6);
  out.sets = Math.min(opts.sets || 5, Math.floor(24 / out.reps));
  out.why.push(`Fast: body weight only, ${out.sets} × ${out.reps} (about ${Math.round(f * 100)}% of the ${Math.round(maxR)} reps you could do), each rep as explosive as you can. End the set as soon as a rep is visibly slower than your first; a short set doesn't count against you.${easy ? ' Your last sessions felt very easy, so the reps go up.' : hardLast ? ' Last time was hard, so fewer reps to keep them fast.' : ''}`);
}
/*
 * Jumps and plyometrics. Quality over quantity: low volumes work as well as high ones (about 42 jumps a session was as
 * good as about 160, and 2 sessions a week as good as more: Ramirez-Campillo et al. 2020). No load progression; the
 * dose stays in a sensible range and only eases off when the last session felt hard.
 * Max jumps: single all-out reps with a full reset between them. Plyometrics: short sets of quick rebounds.
 */
const isJump = ex => !!(ex && (ex.jump || ex.muscle === 'Jumps'));
const JUMP_DOSE = {
  max: { sets: 1, reps: [4, 6], rest: '30–60 s between reps', note: 'one all-out jump at a time: step back, reset, then jump again' },
  low: { sets: 2, reps: [8, 12], rest: '1–1.5 min', note: 'quick, stiff ankles, minimal ground time' },
  mod: { sets: 3, reps: [5, 8], rest: '1.5–2 min', note: 'land and rebound straight away' },
  high: { sets: 3, reps: [3, 5], rest: '2–3 min', note: 'only while each rep is sharp; these are the most demanding' }
};
function jumpPlan(ex, hist, profile, opts) {
  const kind = ex.lvl || 'mod';
  const D = (ex.jump === 'max' ? JUMP_DOSE.max : JUMP_DOSE[kind]) || JUMP_DOSE.mod;
  const valid = (hist || []).filter(h => (h.sets || []).some(s => s.r > 0));
  const why = [], flags = ['jump'];
  let sets = D.sets, reps = Math.round((D.reps[0] + D.reps[1]) / 2);
  const effs = valid.slice(0, 2).map(h => h.effort || 3);
  if (effs.length && effs[0] >= 4) { if (sets > 1) sets -= 1; else reps = D.reps[0]; why.push(`Last time felt hard (${effs[0]}/5), so a bit less today. Jumps only help while they are fresh.`); }
  else if (effs.length === 2 && effs.every(e => e <= 2)) { reps = D.reps[1]; why.push('The last two sessions felt easy, so the top of the range today. More is not better here: quality first.'); }
  if (kind === 'high' && profile.exp === 'beginner') why.push('These are high-intensity. If you are new to jumping, build up with pogo hops and box jumps for a few weeks first.');
  if (MODES[profile.mode]?.power && ex.jump === 'max' && !ex.upper) why.push('On a heavy day you can also do these 3–7 min after a heavy squat set: that rest window gave the biggest boost to jumps (Zhou et al. 2026).');
  why.push('Do jumps first in the session, after your warm-up, while you are fresh. Keep the total to about 40 jumps across all jump exercises.');
  if (valid.length) {
    const d = daysBetween(valid[0].date, opts.today);
    if (d < 2) { flags.push('recent'); why.push('You jumped less than 48 h ago. Legs recover from jumping like from lifting, so consider a different day.'); }
  }
  if (opts.deload) { sets = Math.max(1, Math.ceil(sets / 2)); if (sets === 1 && D.sets === 1) reps = D.reps[0]; why.push('Deload week: fewer jumps, same quality.'); flags.push('deload'); }
  else if (opts.readiness === 'low') { if (sets > 1) sets -= 1; else reps = D.reps[0]; why.push('You feel rough today: fewer jumps.'); flags.push('low'); }
  if (ex.jump === 'max') why.unshift(`${ex.upper ? 'Max throws' : 'Max jumps'}: ${reps} single reps, ${ex.upper ? 'one all-out throw at a time: reset fully, then throw again' : D.note}. Every rep should be your best effort; stop when one is clearly worse than your best.`);
  else why.unshift(`Plyometrics (${({ low: 'low', mod: 'moderate', high: 'high' })[kind]} intensity): ${sets} × ${reps}, ${D.note}. End a set as soon as the rebounds get slower or lower.`);
  return { sets, reps, range: D.reps.slice(), weight: 0, rest: D.rest, why, flags, inc: 2.5, bw: true, zone: null, zoneLabel: '', target: '1–3', jump: true, e1: 0 };
}
/*
 * Performance mode: plan sets by movement instead of by exercise. Each lift counts 1 set for its main movement and
 * half a set for one it also trains (the direct = 1, indirect = 0.5 counting of Pelland et al. 2026 and Remmert et al.
 * 2025, which they apply per muscle or lift; applying it per movement is our choice). For strength, extra sets in one
 * session stop adding a detectable benefit at about 2 direct or 3.5 fractional sets, so each movement gets about 5 in
 * total and no lift more than 4 (3 on heavy days). Jumps don't count.
 */
const MOVES = ['push', 'pull', 'squat', 'hinge'];
const MOVE_TARGET = 5;
const MOVE_MUSCLE = { Chest: { push: 1 }, Shoulders: { push: 1 }, Triceps: { push: 1 }, Back: { pull: 1 }, Biceps: { pull: 1 }, Quads: { squat: 1, hinge: 0.5 }, Hamstrings: { hinge: 1 }, Glutes: { hinge: 1 } };
const MOVE_EX = {
  deadlift: { hinge: 1, squat: 0.5 }, clean: { hinge: 1, squat: 0.5 }, thruster: { squat: 1, hinge: 0.5, push: 0.5 }, burpee: { push: 0.5, squat: 0.5 },
  'leg-ext': { squat: 0.5 }, 'face-pull': { pull: 0.5 }, 'rear-fly': { pull: 0.5 },
  'sq-clean': { hinge: 1, squat: 1 }, 'hang-clean': { hinge: 1, squat: 1 }, 'hang-pclean': { hinge: 1, squat: 0.5 }, 'clean-jerk': { hinge: 1, squat: 1, push: 0.5 },
  snatch: { hinge: 1, squat: 1 }, 'power-snatch': { hinge: 1, squat: 0.5 }, 'hang-snatch': { hinge: 1, squat: 1 }, 'hang-psnatch': { hinge: 1, squat: 0.5 },
  'clean-pull': { hinge: 1 }, 'snatch-pull': { hinge: 1 }, 'push-press': { push: 1, squat: 0.5 }, 'push-jerk': { push: 1, squat: 0.5 }, 'split-jerk': { push: 1, squat: 0.5 },
  'db-snatch': { hinge: 1, squat: 0.5 }, 'db-clean': { hinge: 1, squat: 0.5 }, 'db-thruster': { squat: 1, hinge: 0.5, push: 0.5 }, 'db-push-press': { push: 1, squat: 0.5 },
  'good-morning': { hinge: 1 }, 'sumo-dl': { hinge: 1, squat: 0.5 }, 'db-deadlift': { hinge: 1, squat: 0.5 }, 'db-hip-thrust': { hinge: 1 },
  'bb-shrug': { pull: 0.5 }, 'db-shrug': { pull: 0.5 }, 'bb-upright': { pull: 0.5 }, 'db-upright': { pull: 0.5 }, 'db-pullover': { pull: 0.5 }
};
/* Sets each set of an exercise counts for, per movement. Isolation work counts half. */
function exMoves(ex) {
  if (!ex || isJump(ex)) return {};
  if (MOVE_EX[ex.id]) return MOVE_EX[ex.id];
  const m = MOVE_MUSCLE[ex.muscle] || {};
  return ex.comp ? m : Object.fromEntries(Object.entries(m).filter(([, v]) => v === 1).map(([k]) => [k, 0.5]));
}
/* items: [{ex, sets}] -> {push, pull, squat, hinge} */
function moveTotals(items) {
  const t = { push: 0, pull: 0, squat: 0, hinge: 0 };
  for (const { ex, sets } of items) for (const [k, v] of Object.entries(exMoves(ex))) t[k] += v * sets;
  return t;
}
/* Sets per compound lift, in session order: one each, then one more at a time, earlier lifts first, while every movement
   the lift trains stays within the target. fixed: {id: sets} for exercises whose sets are already decided. */
function budgetSets(exs, zone, fixed) {
  fixed = fixed || {};
  const cap = zone === 1 ? 3 : 4, out = {};
  const lifts = exs.filter(ex => ex && ex.comp && !isJump(ex) && fixed[ex.id] == null);
  for (const ex of lifts) out[ex.id] = 1;
  const total = () => moveTotals(exs.filter(Boolean).map(ex => ({ ex, sets: fixed[ex.id] ?? out[ex.id] ?? MODES.performance.iso.sets })));
  for (let more = true; more;) {
    more = false;
    for (const ex of lifts) {
      if (out[ex.id] >= cap) continue;
      const t = total();
      if (Object.entries(exMoves(ex)).some(([k, v]) => t[k] + v > MOVE_TARGET)) continue;
      out[ex.id]++; more = true;
    }
  }
  return out;
}
/* Fast (0) or heavy (1) for the next performance session: the opposite of the last one that had any of these lifts, so
   an upper/lower split still alternates within each day. Fast when there is nothing to go on or variation is off. */
function sessionZone(s) {
  if (s.zone != null) return s.zone;
  const z = (s.entries || []).map(e => e.zone).filter(x => x === 0 || x === 1);
  return z.length ? (z.filter(x => x === 1).length * 2 > z.length ? 1 : 0) : null;
}
function nextZone(sessions, ids, exById, profile) {
  if (!profile.undulate) return 0;
  const lifts = ids.filter(id => { const ex = exById(id); return ex && ex.comp && !isJump(ex); });
  const last = sessions.filter(s => sessionZone(s) != null && (!lifts.length || (s.entries || []).some(e => lifts.includes(e.exId))))
    .sort((a, b) => b.date.localeCompare(a.date) || (b.savedAt || 0) - (a.savedAt || 0))[0];
  return last ? 1 - sessionZone(last) : 0;
}
if (typeof module !== 'undefined') Object.assign(module.exports, { exMoves, moveTotals, budgetSets, nextZone, sessionZone, raiseMax });
function holdAt(o, last, keepReps) {
  if (o.weight < last.top) return;
  o.weight = last.top;
  o.reps = keepReps ? last.minR : clamp(last.minR, o.range[0], o.range[1]);
}
function dropProg(o) { if (o.progIdx != null) { o.why.splice(o.progIdx, 1); o.progIdx = null; } }
function loadToReps(e1, w, rir) { return w > 0 ? 30 * (e1 / w - 1) - rir : 0; }
function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
function fmt1(x) { return (Math.round(x * 10) / 10).toString(); }
function fmtSet(w, r, bw) { return bw ? (w > 0 ? `BW+${fmt1(w)} kg × ${r}` : `${r} reps`) : `${fmt1(w)} kg × ${r}`; }

/* History of one exercise from all sessions, newest first. */
function histFor(sessions, exId) {
  const out = [];
  for (const s of sessions) for (const e of s.entries || []) if (e.exId === exId) out.push({ date: s.date, sets: e.sets, effort: e.effort, deload: !!s.deload, zone: e.zone ?? null });
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

/*
 * Global deload status.
 * sessions: all sessions (any order). meta: {deloadFrom, deloadUntil, snoozeUntil}
 */
function deloadStatus(sessions, profile, meta, today) {
  meta = meta || {};
  if (meta.deloadUntil && today <= meta.deloadUntil) return { state: 'active', until: meta.deloadUntil, reasons: [] };
  const done = sessions.filter(s => s.date <= today).sort((a, b) => a.date.localeCompare(b.date));
  if (done.length < 3) return { state: 'none', reasons: [], weeks: 0 };

  /* Start of the current block: after the last deload, or after a break of 10+ days, or the first session. */
  let start = done[0].date;
  for (let i = 1; i < done.length; i++) if (daysBetween(done[i - 1].date, done[i].date) >= 10) start = done[i].date;
  for (const s of done) if (s.deload && s.date >= start) start = addDays(s.date, 1);
  if (meta.deloadUntil && meta.deloadUntil >= start && meta.deloadUntil < today) start = addDays(meta.deloadUntil, 1);
  const lastGap = daysBetween(done[done.length - 1].date, today);
  if (lastGap >= 10) return { state: 'none', reasons: [], weeks: 0, note: 'Your recent break already works as a deload.' };

  const weeks = Math.floor(daysBetween(start, today) / 7);
  const reasons = [];
  const exp = EXP[profile.exp] || EXP.intermediate;
  if (weeks >= exp.deloadWeeks) reasons.push(`${weeks} weeks of hard training since your last break (plan: every ${exp.deloadWeeks} weeks at your level).`);

  const recent = done.filter(s => daysBetween(s.date, today) <= 14 && s.date >= start && !s.deload);
  const efforts = recent.flatMap(s => (s.entries || []).map(e => e.effort || 3));
  if (recent.length >= 3 && efforts.length >= 6) {
    const avg = efforts.reduce((a, b) => a + b, 0) / efforts.length;
    if (avg >= 4.2) reasons.push(`Your effort ratings average ${avg.toFixed(1)}/5 over the last two weeks. Fatigue is piling up.`);
  }

  /* Performance drops: last exposure e1RM 5%+ below the best of the previous three, at hard effort. */
  const ids = [...new Set(recent.flatMap(s => (s.entries || []).map(e => e.exId)))];
  const dropped = [];
  for (const id of ids) {
    const h = histFor(done, id).map(x => ({ ...x, s: summarize(x) })).filter(x => x.s && !x.deload);
    if (h.length < 4 || daysBetween(h[0].date, today) > 10 || !(h[0].s.score > 0)) continue;
    const best = Math.max(...h.slice(1, 4).map(x => x.s.score));
    if (h[0].s.score < best * 0.95 && h[0].s.effort >= 4) dropped.push(id);
  }
  if (dropped.length >= 2) reasons.push(`Performance dropped on ${dropped.length} exercises despite hard effort.`);

  if (!reasons.length) return { state: 'none', reasons, weeks, start };
  if (meta.snoozeUntil && today <= meta.snoozeUntil) return { state: 'snoozed', reasons, weeks, start };
  return { state: 'due', reasons, weeks, start, dropped };
}

/* Hard sets per muscle over the last 7 days. */
function weeklySets(sessions, exById, today) {
  const out = {};
  for (const s of sessions) {
    const d = daysBetween(s.date, today);
    if (d < 0 || d > 6) continue;
    for (const e of s.entries || []) {
      const ex = exById(e.exId); if (!ex || isJump(ex)) continue;
      const n = (e.sets || []).filter(x => x.r > 0).length;
      out[ex.muscle] = (out[ex.muscle] || 0) + n;
    }
  }
  return out;
}

/*
 * Training splits. Split vs full-body routines give the same strength and muscle gains when weekly volume is equal
 * (Ramos-Campo et al., J Strength Cond Res 2024, 14 studies), so the split only organises the week. What it changes:
 * how often each muscle is trained (2+ times a week: Schoenfeld et al., Sports Med 2016; frequency helps strength with
 * diminishing returns: Pelland et al. 2024) and how much rest a muscle gets before it is trained again (about 48 h;
 * 72 h after a hard session in Performance mode, Pareja-Blanco et al. 2019).
 */
const SPLITS = {
  none: { label: 'No fixed split', days: [] },
  full: { label: 'Full body', days: [{ name: 'Full body', muscles: ['Chest', 'Back', 'Shoulders', 'Quads', 'Hamstrings', 'Glutes', 'Biceps', 'Triceps', 'Calves', 'Core', 'Full body'], ex: ['squat', 'bb-bench', 'rdl', 'pullup', 'ohp'] }] },
  ul: { label: 'Upper / lower', days: [
    { name: 'Upper', muscles: ['Chest', 'Back', 'Shoulders', 'Biceps', 'Triceps'], ex: ['bb-bench', 'pullup', 'ohp', 'bb-row', 'db-curl', 'pushdown'] },
    { name: 'Lower', muscles: ['Quads', 'Hamstrings', 'Glutes', 'Calves', 'Core', 'Full body'], ex: ['squat', 'rdl', 'bss', 'leg-curl', 'calf-stand'] }] },
  ppl: { label: 'Push / pull / legs', days: [
    { name: 'Push', muscles: ['Chest', 'Shoulders', 'Triceps'], ex: ['bb-bench', 'ohp', 'db-incline', 'lat-raise', 'pushdown'] },
    { name: 'Pull', muscles: ['Back', 'Biceps'], ex: ['pullup', 'bb-row', 'cable-row', 'face-pull', 'db-curl'] },
    { name: 'Legs', muscles: ['Quads', 'Hamstrings', 'Glutes', 'Calves', 'Core', 'Full body'], ex: ['squat', 'rdl', 'leg-press', 'leg-curl', 'calf-stand'] }] },
  custom: { label: 'Custom', days: [] }
};
/* Muscles that count for the twice-a-week check (core and calves recover fast and are often trained indirectly). */
const MAIN_MUSCLES = ['Chest', 'Back', 'Shoulders', 'Quads', 'Hamstrings', 'Glutes', 'Biceps', 'Triceps'];
const MUSCLE_DEFAULT = { Chest: 'bb-bench', Back: 'bb-row', Shoulders: 'ohp', Quads: 'squat', Hamstrings: 'rdl', Glutes: 'hip-thrust', Biceps: 'db-curl', Triceps: 'pushdown', Calves: 'calf-stand', Core: 'plank', 'Full body': 'clean' };

function splitDays(profile) {
  const k = SPLITS[profile.split] ? profile.split : 'none';
  if (k === 'custom') return (profile.days || []).filter(d => d && d.muscles && d.muscles.length).map(d => ({ name: d.name || 'Day', muscles: d.muscles }));
  return SPLITS[k].days;
}
/* Muscles an exercise loads. Jumps count toward the legs (or chest and triceps for upper-body throws and plyo push-ups). */
function exMuscles(ex) {
  if (!ex) return [];
  if (isJump(ex)) return ex.upper ? ['Chest', 'Triceps'] : ['Quads', 'Glutes', 'Calves'];
  return ex.muscle ? [ex.muscle] : [];
}
function sessionMuscles(s, exById) {
  return [...new Set((s.entries || []).flatMap(e => exMuscles(exById(e.exId))))];
}
/* Which split day a logged session was: the day that covers most of its muscles. -1 if none fits. */
function dayOf(s, days, exById) {
  const ms = sessionMuscles(s, exById);
  if (!ms.length || !days.length) return -1;
  let best = -1, bestScore = 0;
  days.forEach((d, i) => {
    const hit = ms.filter(m => d.muscles.includes(m)).length / ms.length;
    const score = hit - d.muscles.length * 0.001;
    if (hit >= 0.5 && score > bestScore) { best = i; bestScore = score; }
  });
  return best;
}
/* Next day in the rotation: the one after the most recent session that matches a day. */
function nextDay(sessions, days, exById, today) {
  if (days.length <= 1) return { idx: days.length ? 0 : -1, last: null };
  const done = sessions.filter(s => s.date <= today && !s.activity).sort((a, b) => b.date.localeCompare(a.date) || (b.savedAt || 0) - (a.savedAt || 0));
  for (const s of done) {
    const i = dayOf(s, days, exById);
    if (i >= 0) return { idx: (i + 1) % days.length, last: { idx: i, date: s.date } };
  }
  return { idx: 0, last: null };
}
/* Most recent time each muscle was trained: days ago and the hardest effort rating that session. */
function muscleLast(sessions, exById, today) {
  const out = {};
  for (const s of sessions) {
    const d = daysBetween(s.date, today);
    if (d < 0) continue;
    for (const e of s.entries || []) {
      const ex = exById(e.exId);
      const eff = Math.max(e.effort || 3, ex && ((isJump(ex) && ex.lvl === 'high') || ex.hard) ? 4 : 0);
      for (const m of exMuscles(ex)) {
        const o = out[m];
        if (!o || d < o.days) out[m] = { days: d, effort: eff };
        else if (d === o.days) o.effort = Math.max(o.effort, eff);
      }
    }
  }
  return out;
}
/* Muscles in today's picks that have not recovered yet: trained under 48 h ago, or under 72 h after a hard (4-5) session in Performance mode. */
function recoveryWarnings(ids, sessions, exById, profile, today) {
  const last = muscleLast(sessions, exById, today);
  const perf = MODES[profile.mode]?.power;
  const out = [];
  for (const m of [...new Set(ids.flatMap(id => exMuscles(exById(id))))]) {
    if (m === 'Core' || m === 'Full body') continue;
    const l = last[m]; if (!l) continue;
    if (l.days < 2) out.push({ muscle: m, days: l.days, effort: l.effort, need: 48 });
    else if (perf && l.days < 3 && l.effort >= 4) out.push({ muscle: m, days: l.days, effort: l.effort, need: 72 });
  }
  return out;
}
/*
 * When each muscle is ready again: 48 h after it was trained, 72 h after a hard (4-5) session in Performance mode,
 * and 72 h after a session with many sets for it (6+), since recovery takes longer as volume and effort rise.
 */
function muscleReady(sessions, exById, profile, today) {
  const perf = MODES[profile.mode]?.power;
  const out = {};
  for (const s of sessions) {
    if (s.date > today) continue;
    const per = {};
    for (const e of s.entries || []) {
      const ex = exById(e.exId);
      const n = (e.sets || []).filter(x => x.r > 0).length;
      /* High-intensity plyometrics count as a hard session for the legs. */
      const eff = Math.max(e.effort || 3, ex && ((isJump(ex) && ex.lvl === 'high') || ex.hard) ? 4 : 0);
      for (const m of exMuscles(ex)) {
        if (m === 'Full body') continue;
        const o = per[m] || (per[m] = { sets: 0, effort: 0, jumpHard: false });
        o.sets += isJump(ex) || ex.activity ? 0 : n; o.effort = Math.max(o.effort, eff);
        if ((isJump(ex) && ex.lvl === 'high') || ex.hard) o.jumpHard = true;
      }
    }
    for (const m in per) {
      const hard = (perf && per[m].effort >= 4) || per[m].sets >= 6 || per[m].jumpHard;
      const need = s.deload ? 1 : m === 'Core' || m === 'Calves' ? 1 : hard ? 3 : 2;
      const ready = addDays(s.date, need);
      if (!out[m] || ready > out[m].ready) out[m] = { ready, from: s.date, need, sets: per[m].sets, effort: per[m].effort, act: s.activity || null };
    }
  }
  return out;
}
/* Suggested next session: the next split day (or, with no split, the muscles that are ready) and the first date
   all its main muscles have recovered. Never the same day as the last session. */
function nextSession(sessions, days, exById, profile, today) {
  const done = sessions.filter(s => s.date <= today);
  if (!done.length) return null;
  const ready = muscleReady(done, exById, profile, today);
  const lifts = done.filter(s => !s.activity);
  if (!lifts.length) return null;
  const lastDate = lifts.map(s => s.date).sort().pop();
  const minDate = addDays(lastDate, 1);
  const dateFor = ms => {
    const lim = ms.filter(m => ready[m] && m !== 'Core' && m !== 'Calves' && m !== 'Full body');
    const d = lim.reduce((acc, m) => ready[m].ready > acc ? ready[m].ready : acc, minDate);
    return { date: d, limit: lim.filter(m => ready[m].ready === d && d > minDate) };
  };
  if (days.length) {
    const nx = nextDay(done, days, exById, today);
    const opts = days.map((d, i) => ({ idx: i, ...dateFor(d.muscles) }));
    const planned = opts[nx.idx];
    const earliest = opts.slice().sort((a, b) => a.date.localeCompare(b.date) || (a.idx === nx.idx ? -1 : b.idx === nx.idx ? 1 : 0))[0];
    return { kind: 'split', idx: nx.idx, date: planned.date, limit: planned.limit, alt: earliest.date < planned.date ? earliest : null, ready, lastDate };
  }
  const main = MAIN_MUSCLES;
  const tomorrow = addDays(today > lastDate ? today : lastDate, today > lastDate ? 0 : 1);
  const readyNow = main.filter(m => !ready[m] || ready[m].ready <= tomorrow);
  const later = main.filter(m => !readyNow.includes(m)).map(m => ({ muscle: m, date: ready[m].ready })).sort((a, b) => a.date.localeCompare(b.date));
  return { kind: 'free', date: tomorrow, readyNow, later, ready, lastDate };
}
/*
 * Body map status per muscle, from sets, effort and days since training. Each recent session leaves
 * sets x (effort / 3) of fatigue that fades linearly over the muscle's recovery time (48 h, 72 h after a hard
 * session, 24 h for core and calves). Red: 3+ left, yellow: some left, green: recovered, grey: not trained in 14 days.
 */
const SECONDARY = { Chest: 'Triceps', Shoulders: 'Triceps', Back: 'Biceps', Quads: 'Glutes', Hamstrings: 'Glutes', Glutes: 'Hamstrings' };
const MAP_MUSCLES = ['Chest', 'Back', 'Shoulders', 'Biceps', 'Triceps', 'Core', 'Quads', 'Hamstrings', 'Glutes', 'Calves'];
function muscleStatus(sessions, exById, profile, today) {
  const perf = MODES[profile.mode]?.power;
  const out = {};
  for (const m of MAP_MUSCLES) out[m] = { score: 0, status: 'none', last: null, ready: null };
  for (const s of sessions) {
    const d = daysBetween(s.date, today);
    if (d < 0 || d > 14) continue;
    const per = {};
    for (const e of s.entries || []) {
      const ex = exById(e.exId); if (!ex) continue;
      const n = (e.sets || []).filter(x => x.r > 0).length; if (!n) continue;
      const eff = Math.max(e.effort || 3, (isJump(ex) && ex.lvl === 'high') || ex.hard ? 4 : 0);
      const ms = ex.muscle === 'Full body' ? [['Quads', 0.5], ['Glutes', 0.5], ['Hamstrings', 0.5], ['Back', 0.5], ['Shoulders', 0.5]] : exMuscles(ex).map(m => [m, isJump(ex) ? 0.7 : 1]);
      /* Compound lifts also work a helper muscle at about half the dose (e.g. bench press: triceps). */
      if (ex.comp && !isJump(ex) && SECONDARY[ex.muscle]) ms.push([SECONDARY[ex.muscle], 0.5, 0.5]);
      for (const [m, w, sw = 1] of ms) {
        if (!out[m]) continue;
        const o = per[m] || (per[m] = { sets: 0, effort: 0, load: 0, jumpHard: false });
        o.sets += n * sw; o.effort = Math.max(o.effort, eff); o.load += n * w * (eff / 3);
        if ((isJump(ex) && ex.lvl === 'high') || ex.hard) o.jumpHard = true;
      }
    }
    for (const m in per) {
      const o = per[m];
      const hard = (perf && o.effort >= 4) || o.sets >= 6 || o.jumpHard;
      const need = s.deload || m === 'Core' || m === 'Calves' ? 1 : hard ? 3 : 2;
      out[m].score += o.load * Math.max(0, 1 - d / need);
      const L = out[m].last;
      if (!L || s.date > L.date) out[m].last = { date: s.date, sets: s.activity ? 0 : o.sets, effort: o.effort, need, acts: s.activity ? [s.activity] : [] };
      else if (s.date === L.date) { L.sets += s.activity ? 0 : o.sets; L.effort = Math.max(L.effort, o.effort); L.need = Math.max(L.need, need); if (s.activity) L.acts.push(s.activity); }
      const r = addDays(s.date, need);
      if (!out[m].ready || r > out[m].ready) out[m].ready = r;
    }
  }
  for (const m of MAP_MUSCLES) {
    const o = out[m];
    o.status = !o.last ? 'none' : o.score >= 3 ? 'red' : o.score > 0 ? 'yellow' : 'green';
  }
  return out;
}

/*
 * Other training (sport, cardio) logged by hand or imported from Apple Health. Each sport loads muscles by a rough
 * profile; minutes become "equivalent sets" (15 min of full involvement = 1 set) so they feed the body map, the recovery
 * warnings and the next-session advice like lifting does. Jump- and sprint-heavy sports at effort 4-5 count as a hard
 * session for the legs (72 h), like high-intensity plyometrics. These weights are coaching estimates, not measured.
 */
const LEGS_JUMP = { Quads: 1, Glutes: 1, Calves: 1, Hamstrings: 0.7, Core: 0.4 };
const SPORTS = {
  padel: { label: 'Padel', load: { ...LEGS_JUMP, Shoulders: 0.5 }, jumpy: true },
  tennis: { label: 'Tennis', load: { ...LEGS_JUMP, Shoulders: 0.6 }, jumpy: true },
  squash: { label: 'Squash', load: { ...LEGS_JUMP, Shoulders: 0.4 }, jumpy: true },
  badminton: { label: 'Badminton', load: { ...LEGS_JUMP, Shoulders: 0.5 }, jumpy: true },
  soccer: { label: 'Football', load: { ...LEGS_JUMP, Hamstrings: 1 }, jumpy: true },
  basketball: { label: 'Basketball', load: { ...LEGS_JUMP, Shoulders: 0.3 }, jumpy: true },
  volleyball: { label: 'Volleyball', load: { ...LEGS_JUMP, Shoulders: 0.6 }, jumpy: true },
  handball: { label: 'Handball', load: { ...LEGS_JUMP, Shoulders: 0.6 }, jumpy: true },
  running: { label: 'Running', load: { Quads: 0.7, Calves: 1, Hamstrings: 0.6, Glutes: 0.5 } },
  cycling: { label: 'Cycling', load: { Quads: 1, Glutes: 0.6, Calves: 0.3, Hamstrings: 0.3 } },
  hiking: { label: 'Hiking', load: { Quads: 0.5, Calves: 0.5, Glutes: 0.4 } },
  walking: { label: 'Walking', load: { Calves: 0.2, Quads: 0.1 } },
  swimming: { label: 'Swimming', load: { Back: 1, Shoulders: 1, Chest: 0.4, Triceps: 0.4, Core: 0.3 } },
  rowing: { label: 'Rowing', load: { Back: 1, Quads: 0.6, Biceps: 0.5, Hamstrings: 0.4, Glutes: 0.4 } },
  climbing: { label: 'Climbing', load: { Back: 1, Biceps: 1, Shoulders: 0.5, Core: 0.4 } },
  hiit: { label: 'HIIT', load: { Quads: 0.7, Glutes: 0.6, Calves: 0.6, Shoulders: 0.4, Chest: 0.3, Core: 0.5 }, jumpy: true },
  yoga: { label: 'Yoga or mobility', load: { Core: 0.2 } },
  other: { label: 'Other', load: { Quads: 0.4, Calves: 0.4, Glutes: 0.3 } }
};
/* Apple Health workout names (spaces removed, lower case) mapped to a sport. Strength workouts are skipped: lifting is logged here. */
const HK_SPORT = { padel: 'padel', paddlesports: 'padel', racquetball: 'squash', tennis: 'tennis', tabletennis: 'other', squash: 'squash', badminton: 'badminton', soccer: 'soccer', football: 'soccer', americanfootball: 'soccer', australianfootball: 'soccer', rugby: 'soccer', basketball: 'basketball', volleyball: 'volleyball', handball: 'handball', running: 'running', run: 'running', outdoorrun: 'running', indoorrun: 'running', trackandfield: 'running', cycling: 'cycling', outdoorcycle: 'cycling', indoorcycle: 'cycling', hiking: 'hiking', walking: 'walking', swimming: 'swimming', poolswim: 'swimming', openwaterswim: 'swimming', rowing: 'rowing', rower: 'rowing', climbing: 'climbing', highintensityintervaltraining: 'hiit', hiit: 'hiit', crosstraining: 'hiit', mixedcardio: 'hiit', yoga: 'yoga', pilates: 'yoga', flexibility: 'yoga', mindandbody: 'yoga', cooldown: 'yoga',
  /* Strava sport types */
  ride: 'cycling', virtualride: 'cycling', ebikeride: 'cycling', mountainbikeride: 'cycling', emountainbikeride: 'cycling', gravelride: 'cycling', velomobile: 'cycling',
  trailrun: 'running', virtualrun: 'running', walk: 'walking', hike: 'hiking', swim: 'swimming', virtualrow: 'rowing', rockclimbing: 'climbing',
  crossfit: 'hiit', pickleball: 'tennis' };
const HK_SKIP = ['traditionalstrengthtraining', 'functionalstrengthtraining', 'strengthtraining', 'coretraining', 'weighttraining'];
/* Effort guess for imported workouts from energy per minute, when no rating is given. */
function effortFromKcal(kcal, min) {
  if (!(kcal > 0) || !(min > 0)) return 3;
  const r = kcal / min;
  return r < 4 ? 2 : r < 8 ? 3 : r < 11 ? 4 : 5;
}
/* Parse Shortcut text: groups of date[time]-type-minutes[-kcal], e.g. "20261219-padel-75-640" or "202612191930-other-75-640".
   Accepts hyphens, spaces or new lines. */
function parseHealth(text) {
  const out = [], skipped = [];
  const t = String(text || '').toLowerCase()
    .replace(/\b(\d{1,2}):(\d{2}):(\d{2})\b/g, (_, h, m) => String(+h * 60 + +m))   /* 1:15:00 -> 75 */
    .replace(/(\d)[.,]\d+/g, '$1')                                                   /* 75.4 -> 75, 640,2 -> 640 */
    .replace(/\b(kcal|cal|calories|kilocalories|min|mins|minutes)\b/g, ' ')
    .replace(/([a-z])[ _]+(?=[a-z])/g, '$1').replace(/[^a-z0-9]+/g, '-');
  const re = /(20\d{6})(\d{4})?-([a-z]+)-(\d{1,4})(?:-(\d{1,5}))?(?=-20\d{6}(?:\d{4})?-|-?$|-[a-z])/g;
  let m;
  while ((m = re.exec(t))) {
    const [, d, hm, type, mi, kc] = m;
    const date = d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8);
    if (HK_SKIP.includes(type)) { skipped.push(type); continue; }
    const min = +mi, kcal = kc ? +kc : 0;
    if (!(min > 0)) continue;
    const time = hm && +hm.slice(0, 2) < 24 && +hm.slice(2) < 60 ? hm.slice(0, 2) + ':' + hm.slice(2) : '';
    out.push({ date, time, sport: HK_SPORT[type] || (SPORTS[type] ? type : 'other'), raw: type, min, kcal, effort: effortFromKcal(kcal, min), source: 'health' });
  }
  return { acts: out, skipped };
}
/* Health logs every walk and commute as a workout. Sort imports into ones worth checking and ones to ignore:
   shorter than minMin minutes, or lighter than minRate kcal per minute (when energy is known). */
const HK_FILTER = { minMin: 20, minRate: 5 };
function healthFilter(acts, opts) {
  const o = { ...HK_FILTER, ...(opts || {}) };
  const keep = [], short = [], light = [];
  for (const a of acts) {
    if (a.min < o.minMin) short.push(a);
    else if (a.kcal > 0 && a.kcal / a.min < o.minRate) light.push(a);
    else keep.push(a);
  }
  return { keep, short, light };
}
const healthKey = a => [a.date, a.time || '', a.raw, a.min].join('|');
/* Turn activities into session-like records for the recovery functions. Exercise ids '@act-<Muscle>-<h|n>' resolve through actEx. */
function activitySessions(acts) {
  return (acts || []).map(a => {
    const sp = SPORTS[a.sport] || SPORTS.other;
    const hard = !!sp.jumpy && a.effort >= 4;
    const entries = Object.entries(sp.load).map(([m, w]) => {
      const n = Math.round(a.min / 15 * w);
      return n > 0 ? { exId: `@act-${m}-${hard ? 'h' : 'n'}`, effort: a.effort, sets: Array.from({ length: n }, () => ({ w: 0, r: 1 })) } : null;
    }).filter(Boolean);
    return { id: 'act-' + a.id, date: a.date, activity: { sport: a.sport, label: sp.label, min: a.min, effort: a.effort }, entries };
  });
}
function actEx(id) {
  const m = /^@act-([A-Za-z ]+)-([hn])$/.exec(id);
  return m ? { id, name: m[1], muscle: m[1], equip: 'bodyweight', comp: false, activity: true, hard: m[2] === 'h' } : null;
}

/* How often each main muscle gets trained per week with this split and number of sessions. */
function splitFrequency(days, freq) {
  if (!days.length) return null;
  const f = {};
  for (const m of MAIN_MUSCLES) f[m] = freq * days.filter(d => d.muscles.includes(m)).length / days.length;
  const low = MAIN_MUSCLES.filter(m => f[m] > 0 && f[m] < 1.95);
  const missing = MAIN_MUSCLES.filter(m => f[m] === 0);
  return { per: f, low, missing };
}

if (typeof module !== 'undefined') module.exports = { maxState, planMax, maxSoFar, HK_SPORT, HK_SKIP, SPORTS, parseHealth, healthFilter, healthKey, HK_FILTER, activitySessions, actEx, effortFromKcal, muscleStatus, MAP_MUSCLES, isJump, jumpPlan, exMuscles, muscleReady, nextSession, SPLITS, splitDays, dayOf, nextDay, muscleLast, recoveryWarnings, splitFrequency, MUSCLE_DEFAULT, MODES, EFFORT, EXP, suggest, deloadStatus, weeklySets, histFor, summarize, e1rm, roundW, daysBetween, addDays, fmtD, incFor };

/*
 * Benchmark lifts and how other exercises relate to them.
 * Ratios are rough coaching rules of thumb for estimated 1RM relative to the benchmark's 1RM
 * (dumbbell ratios are for the total of both dumbbells, or the one dumbbell in one-arm lifts). Each entry lists sources in order of preference.
 * Bodyweight entries: {bw: fraction of body weight moved} turn a strength estimate into max reps.
 */
const BENCHMARKS = ['squat', 'bb-bench', 'deadlift', 'ohp', 'pullup', 'bb-row'];
const DERIVE = {
  'bb-incline': [['bb-bench', 0.8]], 'db-bench': [['bb-bench', 0.74]], 'db-incline': [['bb-bench', 0.64]],
  'db-fly': [['bb-bench', 0.28]], 'cable-fly': [['bb-bench', 0.15]], 'm-chest': [['bb-bench', 0.85]],
  'cgbp': [['bb-bench', 0.85]], 'skull': [['bb-bench', 0.3]], 'pushdown': [['bb-bench', 0.3]], 'oh-ext': [['bb-bench', 0.25]],
  'bb-row': [['bb-bench', 0.75], ['deadlift', 0.45]], 'db-row': [['bb-row', 0.45], ['bb-bench', 0.33]],
  'lat-pd': [['pullup', 0.8], ['bb-row', 0.85], ['bb-bench', 0.7]], 'pullup': [['bb-row', 1.05, { bw: 1 }]], 'cable-row': [['bb-row', 1], ['bb-bench', 0.7]], 'm-row': [['bb-row', 1], ['bb-bench', 0.75]],
  'face-pull': [['ohp', 0.35]], 'db-ohp': [['ohp', 0.8]], 'lat-raise': [['ohp', 0.24]], 'cable-lat': [['ohp', 0.1]], 'rear-fly': [['ohp', 0.2]],
  'front-squat': [['squat', 0.8]], 'leg-press': [['squat', 1.6]], 'hack': [['squat', 1.1]], 'bss': [['squat', 0.44]],
  'lunge': [['squat', 0.44]], 'goblet': [['squat', 0.3]], 'leg-ext': [['squat', 0.45]],
  'rdl': [['deadlift', 0.7]], 'db-rdl': [['deadlift', 0.6]], 'leg-curl': [['deadlift', 0.25]], 'seated-curl': [['deadlift', 0.28]],
  'hip-thrust': [['squat', 1], ['deadlift', 0.8]], 'kb-swing': [['deadlift', 0.2]], 'cable-kick': [['squat', 0.08]],
  'calf-stand': [['squat', 0.7]], 'calf-seat': [['squat', 0.35]],
  'bb-curl': [['bb-bench', 0.4], ['ohp', 0.6]], 'db-curl': [['bb-bench', 0.34]], 'hammer': [['bb-bench', 0.38]], 'cable-curl': [['bb-bench', 0.35]],
  'clean': [['deadlift', 0.55]], 'thruster': [['ohp', 0.9], ['squat', 0.5]],
  'pushup': [['bb-bench', 1, { bw: 0.65 }]], 'dip': [['bb-bench', 1.05, { bw: 1 }]], 'pike-pu': [['ohp', 1, { bw: 0.7 }]],
  'bench-dip': [['bb-bench', 1, { bw: 0.5 }]],
  'chinup': [['pullup', 1.1, { reps: true }]], 'inv-row': [['pullup', 1.8, { reps: true }]],
  /* Olympic lifts, from the power clean (or the deadlift when there is no clean). */
  'sq-clean': [['clean', 1.15], ['deadlift', 0.63]], 'hang-clean': [['clean', 1], ['deadlift', 0.55]], 'hang-pclean': [['clean', 0.9], ['deadlift', 0.5]],
  'clean-jerk': [['clean', 1.1], ['deadlift', 0.6]], 'snatch': [['clean', 0.85], ['deadlift', 0.47]], 'power-snatch': [['clean', 0.75], ['deadlift', 0.41]],
  'hang-snatch': [['clean', 0.8], ['deadlift', 0.44]], 'hang-psnatch': [['clean', 0.7], ['deadlift', 0.39]],
  'clean-pull': [['clean', 1.3], ['deadlift', 0.72]], 'snatch-pull': [['clean', 1.05], ['deadlift', 0.58]],
  'push-press': [['ohp', 1.3]], 'push-jerk': [['ohp', 1.4]], 'split-jerk': [['ohp', 1.5]],
  'db-snatch': [['clean', 0.4], ['ohp', 0.5]], 'db-clean': [['clean', 0.65], ['deadlift', 0.36]], 'db-thruster': [['ohp', 0.75], ['squat', 0.4]], 'db-push-press': [['ohp', 1.0]],
  /* Pull-up variations, in reps relative to your pull-ups. */
  'c2b': [['pullup', 0.8, { reps: true }]], 'neutral-pu': [['pullup', 1.05, { reps: true }]], 'wide-pu': [['pullup', 0.85, { reps: true }]],
  'kip-pu': [['pullup', 1.5, { reps: true }]], 'butterfly-pu': [['pullup', 1.6, { reps: true }]], 'l-pu': [['pullup', 0.6, { reps: true }]],
  'archer-pu': [['pullup', 0.35, { reps: true }]], 'muscle-up': [['pullup', 0.25, { reps: true }]], 'ring-mu': [['pullup', 0.2, { reps: true }]], 'ring-row': [['pullup', 1.8, { reps: true }]],
  /* Barbell and dumbbell versions. */
  'bb-decline': [['bb-bench', 1.05]], 'db-decline': [['bb-bench', 0.8]], 'bb-floor': [['bb-bench', 0.9]], 'db-floor': [['bb-bench', 0.7]],
  'db-pullover': [['bb-bench', 0.3]], 'db-row2': [['bb-row', 0.8]], 'pendlay': [['bb-row', 0.95], ['deadlift', 0.43]],
  'bb-shrug': [['deadlift', 0.8]], 'db-shrug': [['deadlift', 0.7]], 'bb-upright': [['ohp', 0.6]], 'db-upright': [['ohp', 0.5]],
  'bb-front-raise': [['ohp', 0.3]], 'db-front-raise': [['ohp', 0.24]], 'arnold': [['ohp', 0.72]],
  'db-squat': [['squat', 0.45]], 'db-front-squat': [['squat', 0.4]], 'bb-bss': [['squat', 0.5]], 'bb-lunge': [['squat', 0.5]],
  'bb-rev-lunge': [['squat', 0.5]], 'db-rev-lunge': [['squat', 0.44]], 'bb-step': [['squat', 0.45]], 'db-step': [['squat', 0.4]],
  'db-deadlift': [['deadlift', 0.5]], 'sumo-dl': [['deadlift', 1]], 'good-morning': [['deadlift', 0.45], ['squat', 0.5]],
  'db-sl-rdl': [['deadlift', 0.2]], 'db-hip-thrust': [['squat', 0.4], ['deadlift', 0.3]],
  'bb-preacher': [['bb-bench', 0.33]], 'db-preacher': [['bb-bench', 0.28]], 'ez-curl': [['bb-bench', 0.42], ['ohp', 0.62]],
  'db-skull': [['bb-bench', 0.24]], 'db-oh-ext': [['bb-bench', 0.2]], 'db-kickback': [['bb-bench', 0.12]], 'db-cgbp': [['bb-bench', 0.6]],
  'bb-calf': [['squat', 0.6]], 'db-calf': [['squat', 0.25]]
};

/*
 * Estimate a starting base for an exercise with no history of its own.
 * bench(id) -> {e1, maxReps, date, name} for a benchmark, or null.
 */
function deriveBase(ex, bench, profile) {
  const rules = [[ex.id, 1], ...(ex.from ? [[ex.from, (+ex.fromPct || 0) / 100]] : DERIVE[ex.id] || [])];
  const bw = +profile.bw || 0;
  for (let [src, ratio, opt] of rules) {
    if (!(ratio > 0)) continue;
    const b = bench(src);
    if (!b) continue;
    if (src === ex.id) {
      /* This lift itself, converted from a benchmark in the same area. */
      ratio = b.conv || 1;
      if (ex.equip === 'bodyweight') {
        const mr = b.maxReps || (bw && b.e1 ? Math.round(30 * (b.e1 / bw - 1)) : 0);
        if (mr > 0) return { maxReps: mr, date: b.date, src: b.name, derived: true };
        continue;
      }
      if (b.e1 > 0) return { e1: b.e1, date: b.date, src: b.name, ratio, derived: true };
      continue;
    }
    const o = opt || {};
    if (o.reps) {
      const mr = b.maxReps || (bw && b.e1 ? Math.max(1, Math.round(30 * (b.e1 / bw - 1))) : 0);
      if (mr > 0) return { maxReps: Math.max(1, Math.round(mr * ratio)), date: b.date, src: b.name, derived: true };
      continue;
    }
    let e1 = b.e1;
    if (!e1 && b.maxReps && bw && src === 'pullup') e1 = bw * (1 + b.maxReps / 30);
    if (!e1) continue;
    e1 *= ratio;
    if (o.bw) {
      if (!bw) continue;
      const load = bw * o.bw;
      const mr = Math.round(30 * (e1 / load - 1));
      if (mr < 1) continue;
      return { maxReps: Math.min(mr, 60), date: b.date, src: b.name, derived: true };
    }
    return { e1, date: b.date, src: b.name, ratio, via: b.via || '', derived: true };
  }
  return null;
}
if (typeof module !== 'undefined') Object.assign(module.exports, { BENCHMARKS, DERIVE, deriveBase });

/*
 * Forecast of estimated max over the coming months.
 * 1. Training age: gains fall off fast with years trained (about 3.5%/month in year one,
 *    1.5% at two years, about 0.5% after five), the classic novice-to-advanced curve.
 * 2. Age: full rate up to 30, then about 1.2% less per year (slower recovery and anabolic response).
 * 3. Headroom: how close the lift already is to a very high level for your body weight.
 *    Recomputed every month, so each kilo gets harder as you get stronger.
 * 4. Frequency and goal scale the rate. Your own trend is blended in once there is enough data.
 */
/* World-class estimated max as a multiple of body weight; pull-ups in reps. */
const CEIL = { squat: [3.0, 2.2], 'bb-bench': [2.2, 1.35], deadlift: [3.4, 2.6], ohp: [1.45, 0.95], 'bb-row': [1.8, 1.2], pullup: [30, 18] };
const EXP_YEARS = { beginner: 0.5, intermediate: 2, advanced: 5 };
function ceilingFor(id, profile, isReps) {
  const sex = profile.sex === 'f' ? 1 : profile.sex === 'm' ? 0 : -1;
  const pick = c => sex < 0 ? (c[0] + c[1]) / 2 : c[sex];
  let c = CEIL[id], ratio = 1;
  if (!c) {
    const rule = (DERIVE[id] || []).find(r => CEIL[r[0]] && !(r[2] && r[2].bw));
    if (!rule) return null;
    c = CEIL[rule[0]]; ratio = rule[1];
    if (rule[2] && rule[2].reps) return isReps ? pick(c) * ratio : null;
  }
  if (isReps) return id === 'pullup' ? pick(c) : null;
  const bw = +profile.bw || 0;
  /* The pull-up level is in reps: turn it into the total load (body weight + added kg). */
  return !bw ? null : c === CEIL.pullup ? bw * (1 + pick(c) / 30) * ratio : pick(c) * ratio * bw;
}
function forecastFactors(profile) {
  const years = profile.years != null && profile.years !== '' ? +profile.years : EXP_YEARS[profile.exp] ?? 2;
  const base = 0.045 * Math.exp(-years / 1.5) + 0.004;
  const age = +profile.age || 0;
  const ageF = !age ? 1 : age < 18 ? 1.05 : age <= 30 ? 1 : Math.max(0.45, 1 - 0.012 * (age - 30));
  const f = +profile.freq || 3;
  const freqF = f <= 1 ? 0.6 : f === 2 ? 0.9 : f === 3 ? 1 : 1.1;
  const modeF = MODE_GAIN[profile.mode] ?? 0.8;
  return { years, base, ageF, freqF, modeF, rate: base * ageF * freqF * modeF };
}
const MODE_GAIN = { strength: 1, performance: 0.8, hypertrophy: 0.8, maintain: 0.1, endurance: 0.4 };
const headroom = fr => Math.max(0.08, Math.min(1.6, Math.max(0, 1 - fr) / 0.5));
function forecast(cur, months, profile, hist, isReps, ceil) {
  const F = forecastFactors(profile);
  let r0 = F.rate;
  let trend = null;
  const pts = (hist || []).filter(h => h.v > 0);
  if (pts.length >= 3) {
    const t0 = parseD(pts[pts.length - 1].date);
    const span = daysBetween(pts[pts.length - 1].date, pts[0].date);
    if (span >= 21) {
      const xs = pts.map(p => (parseD(p.date) - t0) / 864e5 / 30.4), ys = pts.map(p => p.v);
      const mx = xs.reduce((a, b) => a + b) / xs.length, my = ys.reduce((a, b) => a + b) / ys.length;
      const sl = xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / (xs.reduce((a, x) => a + (x - mx) ** 2, 0) || 1);
      const h0 = ceil ? headroom(cur / ceil) : 1;
      trend = Math.max(0, Math.min(r0 * h0 * 2, sl / my));
    }
  }
  if (isReps) r0 *= 2.5;
  const path = [cur];
  let v = cur;
  for (let m = 0; m < months; m++) {
    const h = ceil ? headroom(v / ceil) : 1;
    let r = r0 * h * Math.pow(0.95, m);
    if (trend != null) r = (r + trend * Math.pow(0.95, m)) / 2;
    v *= 1 + r;
    path.push(v);
  }
  const gain = v - cur;
  return { mid: v, lo: cur + gain * 0.6, hi: cur + gain * 1.3, path, trend, F, level: ceil ? cur / ceil : null, head: ceil ? headroom(cur / ceil) : null };
}
if (typeof module !== 'undefined') Object.assign(module.exports, { forecast, ceilingFor, forecastFactors });

/* Required benchmark areas: pick one lift per area. `canon` is the reference lift other exercises are scaled from. */
const CATS = [
  { k: 'squat', label: 'Squat / legs', canon: 'squat', opts: ['squat', 'front-squat', 'leg-press', 'hack', 'bss', 'goblet'] },
  { k: 'hinge', label: 'Hinge / pull from the floor', canon: 'deadlift', opts: ['deadlift', 'rdl', 'clean', 'hip-thrust', 'db-rdl', 'kb-swing'] },
  { k: 'push', label: 'Push (chest)', canon: 'bb-bench', opts: ['bb-bench', 'db-bench', 'bb-incline', 'm-chest', 'dip', 'pushup'] },
  { k: 'press', label: 'Overhead press', canon: 'ohp', opts: ['ohp', 'db-ohp', 'pike-pu', 'thruster'] },
  { k: 'back', label: 'Back / pull-up or row', canon: 'pullup', opts: ['pullup', 'chinup', 'bb-row', 'db-row', 'lat-pd', 'cable-row', 'm-row'] }
];
const DEFAULT_BENCH = { squat: 'squat', hinge: 'deadlift', push: 'bb-bench', press: 'ohp', back: 'pullup' };

/*
 * Resolve the strength on any reference lift from the person's chosen benchmarks.
 * raw(id) -> {e1, maxReps, date, name} from that lift's own log or typed estimate.
 * Converts e.g. a leg press benchmark into a squat estimate using the DERIVE ratios in reverse.
 */
function makeResolver(raw, benchIds, profile, nameOf) {
  const bw = +profile.bw || 0;
  return function get(id) {
    const own = raw(id);
    if (own) return own;
    for (const x of benchIds) {
      if (x === id) continue;
      const b = raw(x); if (!b) continue;
      const rule = (DERIVE[x] || []).find(r => r[0] === id);
      if (!rule) continue;
      const [, ratio, o = {}] = rule;
      if (o.reps) { if (b.maxReps) return { maxReps: Math.round(b.maxReps / ratio), e1: 0, date: b.date, name: b.name, conv: 1 / ratio, via: nameOf ? nameOf(id) : '' }; continue; }
      let e1 = b.e1;
      if (o.bw) { if (!bw || !b.maxReps) continue; e1 = bw * o.bw * (1 + b.maxReps / 30); }
      if (e1 > 0) return { e1: e1 / ratio, maxReps: 0, date: b.date, name: b.name, conv: 1 / ratio, via: nameOf ? nameOf(id) : '' };
    }
    return null;
  };
}
if (typeof module !== 'undefined') Object.assign(module.exports, { CATS, DEFAULT_BENCH, makeResolver });
