/* Радиобиологические расчёты для справочника (линейно-квадратичная модель).
   Вспомогательный инструмент: не заменяет систему планирования и решение врача и физика.

   BED  = n·d·(1 + d/(α/β))                              Fowler 1989 (PMID 2670032)
   EQD2 = BED / (1 + 2/(α/β))
   BED с поправкой на время = n·d·(1 + d/(α/β)) − K·max(0, T − Tdelay)   RCR 2019, 4-е изд.
   Суммирование ДЛТ + HDR в EQD2 без регистрации изображений         Kim 2021 (PMID 34147581), EMBRACE II
   Кумулятивная доза при повторном облучении: EQD2₁·(1 − восстановление) + EQD2₂   AIRO 2025, Nieder 2006

   Все дозы — в Гр, время — в сутках. Модуль без зависимостей: работает в браузере (window.DoseCalc)
   и в Node (require) для автотестов tests/dosecalc.test.js. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DoseCalc = api;
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function need(x, name, {min = 0, strict = true} = {}) {
    if (typeof x !== 'number' || !Number.isFinite(x) || (strict ? x <= min : x < min))
      throw new RangeError(`${name}: ожидается число ${strict ? '>' : '≥'} ${min}`);
    return x;
  }

  /** BED для n фракций по d Гр. */
  function bed(n, d, ab) {
    need(n, 'n'); need(d, 'd', {strict: false}); need(ab, 'α/β');
    return n * d * (1 + d / ab);
  }

  function eqd2FromBed(b, ab) { need(ab, 'α/β'); return b / (1 + 2 / ab); }
  function bedFromEqd2(e, ab) { need(ab, 'α/β'); return e * (1 + 2 / ab); }

  /** EQD2 для n фракций по d Гр. */
  function eqd2(n, d, ab) { return eqd2FromBed(bed(n, d, ab), ab); }

  /** EQDx: доза в фракциях по x Гр, изоэффективная по BED. */
  function eqdx(b, ab, x) { need(x, 'x'); return b / (1 + x / ab); }

  /** Доза за фракцию, при которой n фракций дают заданную BED (положительный корень квадратного уравнения). */
  function dosePerFraction(targetBed, n, ab) {
    need(n, 'n'); need(ab, 'α/β');
    if (targetBed <= 0) return 0;
    return ab / 2 * (-1 + Math.sqrt(1 + 4 * targetBed / (n * ab)));
  }

  /** Изоэффективная схема: доза за фракцию при n2 фракциях, равная по BED схеме n1 × d1. */
  function isoeffect(n1, d1, ab, n2) {
    const d2 = dosePerFraction(bed(n1, d1, ab), n2, ab);
    return {d: d2, total: d2 * n2};
  }

  /** Потеря BED из-за длительности курса: K Гр/сут после Tdelay (RCR 2019). */
  function timeLoss(T, Tdelay, K) {
    need(T, 'T', {strict: false});
    return K > 0 ? K * Math.max(0, T - Tdelay) : 0;
  }

  /** BED с учётом времени: n·d·(1+d/αβ) − K·max(0, T − Tdelay). */
  function bedTime(n, d, ab, T, Tdelay, K) { return bed(n, d, ab) - timeLoss(T, Tdelay, K); }

  /* ---------- ДЛТ + HDR-брахитерапия (шейка матки) ---------- */

  /** Сумма в EQD2: ДЛТ (D Гр за n фракций, равномерная доза — допущение «худшего случая» для ОАР)
      + каждая фракция HDR отдельно. fractions — физические дозы фракций HDR (D90 или D2cc). */
  function brachySum({ebrtDose, ebrtFractions, fractions, ab}) {
    const e = ebrtDose > 0 ? eqd2(ebrtFractions, ebrtDose / ebrtFractions, ab) : 0;
    const bt = fractions.filter(x => x > 0).map(d => eqd2(1, d, ab));
    const btSum = bt.reduce((a, b) => a + b, 0);
    return {ebrt: e, bt, btSum, total: e + btSum};
  }

  /** Доза на оставшиеся фракции HDR, чтобы сумма EQD2 достигла goal (для мишени — минимум, для ОАР — максимум). */
  function brachyRemaining({current, goal, remaining, ab}) {
    need(remaining, 'оставшиеся фракции');
    const left = goal - current;
    if (left <= 0) return {eqd2Left: left, d: 0};
    return {eqd2Left: left, d: dosePerFraction(bedFromEqd2(left, ab), remaining, ab)};
  }

  /* ---------- Перерыв в лечении (RCR 2019) ---------- */

  /** План: total Гр за n фракций за T сут. Подведено m фракций; осталось r фракций, курс закончится на Tnew сутки.
      Возвращает: предписанные BED опухоли (с временем) и поздних тканей; вариант A — d для восстановления BED опухоли
      (и рост поздней BED); вариант B — d без превышения поздней BED (и дефицит BED опухоли). */
  function gap({total, n, T, delivered, remaining, Tnew, abTumour = 10, abLate = 3, K = 0, Tdelay = 0}) {
    need(total, 'доза'); need(n, 'n'); need(remaining, 'оставшиеся фракции');
    need(delivered, 'подведено', {strict: false});
    if (delivered >= n) throw new RangeError('подведено фракций должно быть меньше запланированных');
    const d = total / n;
    const presT = bedTime(n, d, abTumour, T, Tdelay, K);
    const presL = bed(n, d, abLate);
    const doneT = delivered ? bed(delivered, d, abTumour) : 0;
    const doneL = delivered ? bed(delivered, d, abLate) : 0;
    const lossNew = timeLoss(Tnew, Tdelay, K);
    const tumourAt = dr => doneT + bed(remaining, dr, abTumour) - lossNew;
    const lateAt = dr => doneL + bed(remaining, dr, abLate);
    const dA = dosePerFraction(presT + lossNew - doneT, remaining, abTumour);
    const dB = dosePerFraction(presL - doneL, remaining, abLate);
    const pct = (x, ref) => (x / ref - 1) * 100;
    return {
      d,
      prescribed: {bedTumour: presT, bedLate: presL, eqd2Tumour: eqd2FromBed(presT, abTumour), eqd2Late: eqd2FromBed(presL, abLate)},
      lossPlanned: timeLoss(T, Tdelay, K), lossNew,
      unchanged: {bedTumour: tumourAt(d), deficitPct: pct(tumourAt(d), presT)},
      restoreTumour: {d: dA, bedTumour: tumourAt(dA), bedLate: lateAt(dA), lateExcessPct: pct(lateAt(dA), presL)},
      isoLate: {d: dB, bedTumour: tumourAt(dB), bedLate: lateAt(dB), tumourDeficitPct: pct(tumourAt(dB), presT)},
    };
  }

  /* ---------- Повторное облучение ---------- */

  /** courses: [{dose, fractions}] (физическая доза на орган), ab; recovery — доля восстановления после 1-го курса (0–1). */
  function reirradiation({course1, course2, ab, recovery = 0}) {
    if (recovery < 0 || recovery > 1) throw new RangeError('восстановление: от 0 до 1');
    const b1 = bed(course1.fractions, course1.dose / course1.fractions, ab);
    const b2 = bed(course2.fractions, course2.dose / course2.fractions, ab);
    const b1eff = b1 * (1 - recovery);
    return {
      bed1: b1, bed2: b2, bed1Effective: b1eff, bedCumulative: b1eff + b2,
      eqd2_1: eqd2FromBed(b1, ab), eqd2_2: eqd2FromBed(b2, ab), eqd2_1Effective: eqd2FromBed(b1eff, ab),
      eqd2Cumulative: eqd2FromBed(b1eff + b2, ab),
    };
  }

  /** Спинной мозг (Nieder 2006, α/β = 2 для шейного и грудного отделов): риск миелопатии мал при
      кумулятивной BED ≤135,5 Гр₂, интервале ≥6 мес и BED каждого курса ≤98 Гр₂. Без поправки на восстановление. */
  function niederCord(bed1, bed2, intervalMonths) {
    const checks = {cumulative: bed1 + bed2 <= 135.5, eachCourse: Math.max(bed1, bed2) <= 98, interval: intervalMonths >= 6};
    return {cumulativeBed: bed1 + bed2, ...checks, withinLowRisk: checks.cumulative && checks.eachCourse && checks.interval};
  }

  /** Подсказка доли восстановления по интервалу между курсами (AIRO 2025; надёжно в основном для ЦНС). */
  function airoRecovery(months) {
    if (months > 12) return [0.25, 0.5];
    if (months >= 6) return [0.1, 0.25];
    if (months >= 3) return [0, 0.1];
    return [0, 0];
  }

  return {bed, eqd2, eqd2FromBed, bedFromEqd2, eqdx, dosePerFraction, isoeffect, timeLoss, bedTime,
          brachySum, brachyRemaining, gap, reirradiation, niederCord, airoRecovery};
}));
