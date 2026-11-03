// Шахматный движок: правила, генерация ходов, нотация.
// Доска — массив из 64 клеток, индекс 0 = a8, 7 = h8, 56 = a1, 63 = h1.
// Белые фигуры — заглавные буквы (PNBRQK), чёрные — строчные.
(function (root) {
  const FILES = 'abcdefgh';
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

  const KNIGHT = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
  const KING = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
  const ROOK_DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  const BISHOP_DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];

  const colorOf = (p) => (p ? (p === p.toUpperCase() ? 'w' : 'b') : null);
  const other = (c) => (c === 'w' ? 'b' : 'w');
  const sqName = (i) => FILES[i & 7] + (8 - (i >> 3));
  const sqIndex = (name) => (8 - Number(name[1])) * 8 + FILES.indexOf(name[0]);

  function fromFEN(fen) {
    const [pos, turn, castling, ep, half, full] = fen.split(' ');
    const board = [];
    for (const ch of pos.replace(/\//g, '')) {
      if (/\d/.test(ch)) for (let i = 0; i < Number(ch); i++) board.push(null);
      else board.push(ch);
    }
    return {
      board,
      turn,
      castling: castling === '-' ? '' : castling,
      ep: ep === '-' ? null : sqIndex(ep),
      half: Number(half) || 0,
      full: Number(full) || 1,
    };
  }

  function toFEN(s) {
    let out = '';
    for (let r = 0; r < 8; r++) {
      let empty = 0;
      for (let c = 0; c < 8; c++) {
        const p = s.board[r * 8 + c];
        if (!p) { empty++; continue; }
        if (empty) { out += empty; empty = 0; }
        out += p;
      }
      if (empty) out += empty;
      if (r < 7) out += '/';
    }
    return `${out} ${s.turn} ${s.castling || '-'} ${s.ep === null ? '-' : sqName(s.ep)} ${s.half} ${s.full}`;
  }

  // Ключ позиции для правила троекратного повторения
  const positionKey = (s) => s.board.map((p) => p || '.').join('') + s.turn + s.castling + (s.ep ?? '-');

  // Атакована ли клетка sq фигурами цвета by
  function isAttacked(b, sq, by) {
    const r = sq >> 3, c = sq & 7;
    const own = (p, type) => p && colorOf(p) === by && p.toLowerCase() === type;

    const pr = by === 'w' ? r + 1 : r - 1; // откуда бьёт пешка
    if (pr >= 0 && pr < 8) {
      for (const dc of [-1, 1]) {
        const cc = c + dc;
        if (cc >= 0 && cc < 8 && own(b[pr * 8 + cc], 'p')) return true;
      }
    }
    for (const [dr, dc] of KNIGHT) {
      const rr = r + dr, cc = c + dc;
      if (rr >= 0 && rr < 8 && cc >= 0 && cc < 8 && own(b[rr * 8 + cc], 'n')) return true;
    }
    for (const [dr, dc] of KING) {
      const rr = r + dr, cc = c + dc;
      if (rr >= 0 && rr < 8 && cc >= 0 && cc < 8 && own(b[rr * 8 + cc], 'k')) return true;
    }
    const slide = (dirs, types) => {
      for (const [dr, dc] of dirs) {
        let rr = r + dr, cc = c + dc;
        while (rr >= 0 && rr < 8 && cc >= 0 && cc < 8) {
          const p = b[rr * 8 + cc];
          if (p) {
            if (colorOf(p) === by && types.includes(p.toLowerCase())) return true;
            break;
          }
          rr += dr; cc += dc;
        }
      }
      return false;
    };
    return slide(ROOK_DIRS, 'rq') || slide(BISHOP_DIRS, 'bq');
  }

  function kingSquare(b, color) {
    return b.indexOf(color === 'w' ? 'K' : 'k');
  }

  function inCheck(s, color = s.turn) {
    return isAttacked(s.board, kingSquare(s.board, color), other(color));
  }

  function pseudoMoves(s) {
    const moves = [];
    const b = s.board, us = s.turn, them = other(us);

    for (let from = 0; from < 64; from++) {
      const p = b[from];
      if (!p || colorOf(p) !== us) continue;
      const r = from >> 3, c = from & 7, type = p.toLowerCase();
      const add = (to, extra) => moves.push({ from, to, piece: p, captured: b[to], ...extra });

      if (type === 'p') {
        const dir = us === 'w' ? -1 : 1;
        const startRow = us === 'w' ? 6 : 1;
        const lastRow = us === 'w' ? 0 : 7;
        const pawnTo = (to, extra = {}) => {
          if ((to >> 3) === lastRow) {
            for (const pr of 'qrbn') add(to, { ...extra, promotion: us === 'w' ? pr.toUpperCase() : pr });
          } else add(to, extra);
        };
        const r1 = r + dir;
        if (r1 < 0 || r1 > 7) continue;
        const one = r1 * 8 + c;
        if (!b[one]) {
          pawnTo(one);
          const two = one + dir * 8;
          if (r === startRow && !b[two]) add(two, { flag: 'double' });
        }
        for (const dc of [-1, 1]) {
          const cc = c + dc;
          if (cc < 0 || cc > 7) continue;
          const to = r1 * 8 + cc;
          if (b[to] && colorOf(b[to]) === them) pawnTo(to);
          else if (to === s.ep) add(to, { flag: 'ep', captured: us === 'w' ? 'p' : 'P' });
        }
      } else if (type === 'n' || type === 'k') {
        for (const [dr, dc] of type === 'n' ? KNIGHT : KING) {
          const rr = r + dr, cc = c + dc;
          if (rr < 0 || rr > 7 || cc < 0 || cc > 7) continue;
          const to = rr * 8 + cc;
          if (!b[to] || colorOf(b[to]) === them) add(to);
        }
        if (type === 'k') addCastling(s, from, add);
      } else {
        const dirs = type === 'r' ? ROOK_DIRS : type === 'b' ? BISHOP_DIRS : ROOK_DIRS.concat(BISHOP_DIRS);
        for (const [dr, dc] of dirs) {
          let rr = r + dr, cc = c + dc;
          while (rr >= 0 && rr < 8 && cc >= 0 && cc < 8) {
            const to = rr * 8 + cc;
            if (b[to]) {
              if (colorOf(b[to]) === them) add(to);
              break;
            }
            add(to);
            rr += dr; cc += dc;
          }
        }
      }
    }
    return moves;
  }

  function addCastling(s, from, add) {
    const b = s.board, us = s.turn, them = other(us);
    const home = us === 'w' ? 60 : 4;
    if (from !== home || isAttacked(b, home, them)) return;
    const [kSide, qSide, rook] = us === 'w' ? ['K', 'Q', 'R'] : ['k', 'q', 'r'];
    if (s.castling.includes(kSide) && b[home + 3] === rook && !b[home + 1] && !b[home + 2] &&
        !isAttacked(b, home + 1, them) && !isAttacked(b, home + 2, them)) {
      add(home + 2, { flag: 'castleK' });
    }
    if (s.castling.includes(qSide) && b[home - 4] === rook && !b[home - 1] && !b[home - 2] && !b[home - 3] &&
        !isAttacked(b, home - 1, them) && !isAttacked(b, home - 2, them)) {
      add(home - 2, { flag: 'castleQ' });
    }
  }

  // Делает ход и возвращает НОВОЕ состояние (старое не меняется)
  function makeMove(s, m) {
    const b = s.board.slice();
    const us = s.turn;
    b[m.to] = m.promotion || m.piece;
    b[m.from] = null;
    if (m.flag === 'ep') b[us === 'w' ? m.to + 8 : m.to - 8] = null;
    if (m.flag === 'castleK') { b[m.to - 1] = b[m.to + 1]; b[m.to + 1] = null; }
    if (m.flag === 'castleQ') { b[m.to + 1] = b[m.to - 2]; b[m.to - 2] = null; }

    let castling = s.castling;
    if (castling) {
      if (m.piece === 'K') castling = castling.replace(/[KQ]/g, '');
      if (m.piece === 'k') castling = castling.replace(/[kq]/g, '');
      const corners = { 63: 'K', 56: 'Q', 7: 'k', 0: 'q' };
      for (const sq of [m.from, m.to]) if (corners[sq]) castling = castling.replace(corners[sq], '');
    }

    const isPawn = m.piece === 'P' || m.piece === 'p';
    return {
      board: b,
      turn: other(us),
      castling,
      ep: m.flag === 'double' ? (m.from + m.to) / 2 : null,
      half: isPawn || m.captured ? 0 : s.half + 1,
      full: us === 'b' ? s.full + 1 : s.full,
    };
  }

  function legalMoves(s) {
    return pseudoMoves(s).filter((m) => !inCheck(makeMove(s, m), s.turn));
  }

  function insufficientMaterial(b) {
    const pieces = b.filter((p) => p && p.toLowerCase() !== 'k');
    if (pieces.length === 0) return true;
    if (pieces.length === 1 && 'nNbB'.includes(pieces[0])) return true;
    return false;
  }

  // keys — массив ключей всех позиций партии (для повторения)
  function gameResult(s, keys = []) {
    const moves = legalMoves(s);
    if (moves.length === 0) {
      return inCheck(s) ? { over: true, reason: 'mate', winner: other(s.turn) } : { over: true, reason: 'stalemate' };
    }
    if (insufficientMaterial(s.board)) return { over: true, reason: 'material' };
    if (s.half >= 100) return { over: true, reason: 'fifty' };
    const key = positionKey(s);
    if (keys.filter((k) => k === key).length >= 3) return { over: true, reason: 'repetition' };
    return { over: false };
  }

  // Алгебраическая нотация (SAN): Nf3, exd5, O-O, e8=Q+, Qh7#
  function san(s, m, legal = legalMoves(s)) {
    let out;
    if (m.flag === 'castleK') out = 'O-O';
    else if (m.flag === 'castleQ') out = 'O-O-O';
    else {
      const type = m.piece.toUpperCase();
      const capture = !!m.captured;
      if (type === 'P') {
        out = (capture ? FILES[m.from & 7] + 'x' : '') + sqName(m.to);
        if (m.promotion) out += '=' + m.promotion.toUpperCase();
      } else {
        const rivals = legal.filter((o) => o.piece === m.piece && o.to === m.to && o.from !== m.from);
        let dis = '';
        if (rivals.length) {
          const sameFile = rivals.some((o) => (o.from & 7) === (m.from & 7));
          const sameRank = rivals.some((o) => (o.from >> 3) === (m.from >> 3));
          if (!sameFile) dis = FILES[m.from & 7];
          else if (!sameRank) dis = String(8 - (m.from >> 3));
          else dis = sqName(m.from);
        }
        out = type + dis + (capture ? 'x' : '') + sqName(m.to);
      }
    }
    const next = makeMove(s, m);
    if (inCheck(next)) out += legalMoves(next).length === 0 ? '#' : '+';
    return out;
  }

  const Chess = {
    START, FILES, fromFEN, toFEN, positionKey, colorOf, other, sqName, sqIndex,
    isAttacked, inCheck, pseudoMoves, legalMoves, makeMove, gameResult, san, kingSquare,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Chess;
  else root.Chess = Chess;
})(typeof self !== 'undefined' ? self : this);
