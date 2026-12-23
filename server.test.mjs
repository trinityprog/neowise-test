import assert from "node:assert/strict";
import { once } from "node:events";
import { after, test } from "node:test";

process.env.PORT = "0";
const { server } = await import("./server.mjs");
if (!server.listening) await once(server, "listening");
const url = `http://127.0.0.1:${server.address().port}/api/triage`;

after(() => {
  server.close();
  server.closeAllConnections();
});

async function post(body) {
  const reply = await fetch(url, { method: "POST", body });
  return { code: reply.status, body: await reply.json() };
}

const INVALID_BODIES = {
  "пустая строка": '{"text":""}',
  "одни пробелы": '{"text":"  \\n"}',
  "нет поля text": "{}",
  "text не строка": '{"text":42}',
  "null вместо объекта": "null",
  "битый JSON": '{"text":',
  "пустое тело": "",
};

for (const [name, body] of Object.entries(INVALID_BODIES)) {
  test(`некорректный ввод: ${name}`, async () => {
    assert.deepEqual(await post(body), { code: 400, body: { status: "invalid_input" } });
  });
}

const TOPIC_EXAMPLES = {
  delivery: "Когда будет доставка?",
  pricing: "Какая стоимость?",
  other: "Здравствуйте",
};

for (const [topic, text] of Object.entries(TOPIC_EXAMPLES)) {
  test(`успешный разбор: ${topic}`, async () => {
    assert.deepEqual(await post(JSON.stringify({ text })), {
      code: 200,
      body: { status: "ready", topic, draft: "Спасибо за обращение. Уточним детали заявки." },
    });
  });
}

for (const marker of ["[timeout]", "[error]", "[bad-json]", "[bad-topic]", "[empty-draft]"]) {
  test(`сбой модели: ${marker}`, async () => {
    const startedAt = performance.now();
    const reply = await post(JSON.stringify({ text: `Когда доставка? ${marker}` }));
    const elapsed = performance.now() - startedAt;

    assert.deepEqual(reply, {
      code: 200,
      body: { status: "manual_review", topic: null, draft: null },
    });
    // Имитатор отвечает через 1200 мс, сервер ждёт 300 мс; остальное — запас на медленную машину.
    assert.ok(elapsed < 900, `ответ занял ${Math.round(elapsed)} мс`);
  });
}
