// Бот думает в отдельном потоке, чтобы интерфейс не зависал
importScripts('chess.js', 'ai.js');

self.onmessage = (e) => {
  const { state, level, id } = e.data;
  const move = self.AI.pickMove(state, level);
  self.postMessage({ id, move });
};
