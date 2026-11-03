// ИИ соперника: оценка позиции + negamax с альфа-бета отсечением.
(function (root) {
  const Chess = root.Chess || (typeof require !== 'undefined' ? require('./chess.js') : null);

  const VALUE = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };

  // Таблицы позиционных бонусов (с точки зрения белых, индекс 0 = a8)
  const PST = {
    p: [0, 0, 0, 0, 0, 0, 0, 0, 50, 50, 50, 50, 50, 50, 50, 50, 10, 10, 20, 30, 30, 20, 10, 10, 5, 5, 10, 25, 25, 10, 5, 5,
      0, 0, 0, 20, 20, 0, 0, 0, 5, -5, -10, 0, 0, -10, -5, 5, 5, 10, 10, -20, -20, 10, 10, 5, 0, 0, 0, 0, 0, 0, 0, 0],
    n: [-50, -40, -30, -30, -30, -30, -40, -50, -40, -20, 0, 0, 0, 0, -20, -40, -30, 0, 10, 15, 15, 10, 0, -30, -30, 5, 15, 20, 20, 15, 5, -30,
      -30, 0, 15, 20, 20, 15, 0, -30, -30, 5, 10, 15, 15, 10, 5, -30, -40, -20, 0, 5, 5, 0, -20, -40, -50, -40, -30, -30, -30, -30, -40, -50],
    b: [-20, -10, -10, -10, -10, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 10, 10, 5, 0, -10, -10, 5, 5, 10, 10, 5, 5, -10,
      -10, 0, 10, 10, 10, 10, 0, -10, -10, 10, 10, 10, 10, 10, 10, -10, -10, 5, 0, 0, 0, 0, 5, -10, -20, -10, -10, -10, -10, -10, -10, -20],
    r: [0, 0, 0, 0, 0, 0, 0, 0, 5, 10, 10, 10, 10, 10, 10, 5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5,
      -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, 0, 0, 0, 5, 5, 0, 0, 0],
    q: [-20, -10, -10, -5, -5, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 5, 5, 5, 0, -10, -5, 0, 5, 5, 5, 5, 0, -5,
      0, 0, 5, 5, 5, 5, 0, -5, -10, 5, 5, 5, 5, 5, 0, -10, -10, 0, 5, 0, 0, 0, 0, -10, -20, -10, -10, -5, -5, -10, -10, -20],
    k: [-30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30,
      -20, -30, -30, -40, -40, -30, -30, -20, -10, -20, -20, -20, -20, -20, -20, -10, 20, 20, 0, 0, 0, 0, 20, 20, 20, 30, 10, 0, 0, 10, 30, 20],
    kEnd: [-50, -40, -30, -20, -20, -30, -40, -50, -30, -20, -10, 0, 0, -10, -20, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -10, 30, 40, 40, 30, -10, -30,
      -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -30, 0, 0, 0, 0, -30, -30, -50, -30, -30, -30, -30, -30, -30, -50],
  };

  const mirror = (i) => (7 - (i >> 3)) * 8 + (i & 7);

  // Оценка с точки зрения стороны, которая ходит
  function evaluate(s) {
    const b = s.board;
    let nonPawn = 0;
    for (const p of b) if (p && !'pPkK'.includes(p)) nonPawn += VALUE[p.toLowerCase()];
    const endgame = nonPawn <= 1300;

    let score = 0;
    for (let i = 0; i < 64; i++) {
      const p = b[i];
      if (!p) continue;
      const t = p.toLowerCase();
      const white = p !== t;
      const table = t === 'k' && endgame ? PST.kEnd : PST[t];
      const v = VALUE[t] + table[white ? i : mirror(i)];
      score += white ? v : -v;
    }
    return s.turn === 'w' ? score : -score;
  }

  // Сначала выгодные взятия и превращения — так отсечение работает лучше
  function orderMoves(moves) {
    const prio = (m) =>
      (m.captured ? 10 * VALUE[m.captured.toLowerCase()] - VALUE[m.piece.toLowerCase()] + 1000 : 0) +
      (m.promotion ? 800 : 0);
    return moves.sort((a, b) => prio(b) - prio(a));
  }

  const MATE = 100000;

  function search(s, maxDepth, timeLimitMs) {
    const deadline = Date.now() + timeLimitMs;
    let nodes = 0;
    let aborted = false;

    function quiesce(st, alpha, beta, qdepth) {
      nodes++;
      const stand = evaluate(st);
      if (stand >= beta) return beta;
      if (stand > alpha) alpha = stand;
      if (qdepth <= 0) return alpha;
      const caps = orderMoves(Chess.legalMoves(st).filter((m) => m.captured || m.promotion));
      for (const m of caps) {
        const score = -quiesce(Chess.makeMove(st, m), -beta, -alpha, qdepth - 1);
        if (score >= beta) return beta;
        if (score > alpha) alpha = score;
      }
      return alpha;
    }

    function negamax(st, depth, alpha, beta, ply) {
      if ((++nodes & 1023) === 0 && Date.now() > deadline) aborted = true;
      if (aborted) return 0;
      const moves = Chess.legalMoves(st);
      if (moves.length === 0) return Chess.inCheck(st) ? -MATE + ply : 0;
      if (st.half >= 100) return 0;
      if (depth === 0) return quiesce(st, alpha, beta, 6);
      for (const m of orderMoves(moves)) {
        const score = -negamax(Chess.makeMove(st, m), depth - 1, -beta, -alpha, ply + 1);
        if (score >= beta) return beta;
        if (score > alpha) alpha = score;
      }
      return alpha;
    }

    let rootMoves = orderMoves(Chess.legalMoves(s));
    let best = rootMoves[0];
    let bestScore = 0;

    // Итеративное углубление: глубина 1, 2, 3... пока есть время
    for (let depth = 1; depth <= maxDepth; depth++) {
      let alpha = -Infinity, iterBest = null, iterScore = -Infinity;
      const scored = [];
      for (const m of rootMoves) {
        const score = -negamax(Chess.makeMove(s, m), depth - 1, -Infinity, -alpha, 1);
        if (aborted) break;
        scored.push([m, score]);
        if (score > iterScore) { iterScore = score; iterBest = m; }
        if (score > alpha) alpha = score;
      }
      if (aborted) break;
      best = iterBest;
      bestScore = iterScore;
      // лучший ход ставим первым на следующей итерации
      rootMoves = scored.sort((a, b) => b[1] - a[1]).map((x) => x[0]);
      if (Math.abs(bestScore) > MATE - 100) break; // мат найден
    }
    return { move: best, score: bestScore, nodes };
  }

  // level: 0 — Хомяк, 1 — Сигма, 2 — Аянокоджи
  function pickMove(s, level) {
    const moves = Chess.legalMoves(s);
    if (moves.length === 0) return null;
    if (level === 0) {
      // Хомяк: в основном наугад, но иногда видит, что можно что-то съесть
      const caps = moves.filter((m) => m.captured);
      if (caps.length && Math.random() < 0.5) return caps[Math.floor(Math.random() * caps.length)];
      if (Math.random() < 0.35) return search(s, 1, 200).move;
      return moves[Math.floor(Math.random() * moves.length)];
    }
    if (level === 1) return search(s, 2, 800).move;
    return search(s, 5, 1800).move;
  }

  const AI = { evaluate, search, pickMove, VALUE };
  if (typeof module !== 'undefined' && module.exports) module.exports = AI;
  else root.AI = AI;
})(typeof self !== 'undefined' ? self : this);
