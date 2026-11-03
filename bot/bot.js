// Telegram-бот «Несерьёзный проект». Без библиотек — только fetch (Node 18+).
// Запуск: BOT_TOKEN=... WEBAPP_URL=https://... node bot/bot.js
const TOKEN = process.env.BOT_TOKEN;
const WEBAPP_URL = process.env.WEBAPP_URL;
// Необязательно: прямая ссылка на Mini App из /newapp, вида https://t.me/имя_бота/chess
// С ней игра открывается прямо из группы, без перехода в личку.
const APP_LINK = process.env.APP_LINK;

if (!TOKEN || !WEBAPP_URL) {
  console.error('Нужны переменные окружения BOT_TOKEN и WEBAPP_URL (см. README.md)');
  process.exit(1);
}
if (!WEBAPP_URL.startsWith('https://')) {
  console.error('WEBAPP_URL должен начинаться с https:// — Telegram не открывает http');
  process.exit(1);
}

const QUOTES = [
  '😐 «Пешки, фигуры, люди — всё это просто инструменты.»',
  '😐 «Ты думаешь, что играешь со мной. Нет.»',
  '😐 «Я не проигрываю. Я позволяю тебе думать, что ты выигрываешь.»',
  '🗿 «Подъём в 4:30. Партия в 4:31.»',
  '🗿 «Дисциплина > мотивация. Ферзь > ладья.»',
  '🐹 «Конь ходит буквой Г? Или Ж?»',
  '🎧 «Фигура ушла в ковбеллы.»',
  '💀 «Ферзь на h5 на втором ходу — это не дебют, это крик о помощи.»',
];

async function api(method, body = {}) {
  const res = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!data.ok) throw new Error(`${method}: ${data.description}`);
  return data.result;
}

const playButton = { inline_keyboard: [[{ text: '♟ Играть', web_app: { url: WEBAPP_URL } }]] };

async function handle(msg) {
  const chatId = msg.chat.id;
  const text = (msg.text || '').trim();
  const cmd = text.split(/[\s@]/)[0];

  if (cmd === '/start' || cmd === '/play') {
    // В группах web_app-кнопки не работают. Если есть APP_LINK, игра откроется прямо из группы,
    // иначе отправляем в личку с ботом.
    if (msg.chat.type !== 'private') {
      if (APP_LINK) {
        return api('sendMessage', {
          chat_id: chatId,
          text: '😐 НЕСЕРЬЁЗНЫЙ ПРОЕКТ\nШахматы с фонком. Кто проиграет Аянокоджи — тот класс D.',
          reply_markup: { inline_keyboard: [[{ text: '♟ Играть', url: APP_LINK }]] },
        });
      }
      const me = await api('getMe');
      return api('sendMessage', {
        chat_id: chatId,
        text: '♟ Играть можно в личке со мной:',
        reply_markup: { inline_keyboard: [[{ text: 'Открыть', url: `https://t.me/${me.username}?start=play` }]] },
      });
    }
    return api('sendMessage', {
      chat_id: chatId,
      parse_mode: 'HTML',
      text:
        '<b>НЕСЕРЬЁЗНЫЙ ПРОЕКТ</b> 😐\n\n' +
        'Шахматы с фонком и холодным расчётом.\n\n' +
        '🐹 <b>Хомяк</b> — ходит наугад\n' +
        '🗿 <b>Сигма</b> — думает молча\n' +
        '😐 <b>Аянокоджи</b> — всё по плану\n\n' +
        'Жми кнопку. Включи фонк. Не воспринимай всерьёз.',
      reply_markup: playButton,
    });
  }

  if (cmd === '/meme') {
    return api('sendMessage', { chat_id: chatId, text: QUOTES[Math.floor(Math.random() * QUOTES.length)] });
  }

  if (cmd === '/help') {
    return api('sendMessage', {
      chat_id: chatId,
      text: '/play — открыть игру\n/meme — мудрость дня\n\nВ игре: тапни фигуру, потом клетку. 🎵 — включить фонк.',
    });
  }

  return api('sendMessage', { chat_id: chatId, text: '😐 …\n\nЖми /play', reply_markup: playButton });
}

async function main() {
  const me = await api('getMe');
  console.log(`Бот @${me.username} запущен`);

  await api('setMyCommands', {
    commands: [
      { command: 'play', description: 'Открыть шахматы' },
      { command: 'meme', description: 'Мудрость Аянокоджи' },
      { command: 'help', description: 'Как играть' },
    ],
  });
  // Кнопка «Играть» слева от поля ввода
  await api('setChatMenuButton', { menu_button: { type: 'web_app', text: '♟ Играть', web_app: { url: WEBAPP_URL } } });

  let offset = 0;
  for (;;) {
    try {
      const updates = await api('getUpdates', { offset, timeout: 30, allowed_updates: ['message'] });
      for (const u of updates) {
        offset = u.update_id + 1;
        if (u.message) handle(u.message).catch((e) => console.error('Ошибка ответа:', e.message));
      }
    } catch (e) {
      console.error('Ошибка getUpdates:', e.message);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
