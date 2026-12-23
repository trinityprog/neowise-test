import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { classify } from "./mock-ai.mjs";

const MODEL_TIMEOUT_MS = 300;
const TOPICS = ["delivery", "pricing", "other"];

const html = await readFile(new URL("./index.html", import.meta.url));

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

const isFilledString = (value) => typeof value === "string" && value.trim() !== "";

function parseText(body) {
  try {
    const text = JSON.parse(body)?.text;
    return isFilledString(text) ? text : null;
  } catch {
    return null;
  }
}

// Модель может не поддерживать signal, поэтому ожидание ограничивает и Promise.race.
function classifyWithTimeout(text) {
  const signal = AbortSignal.timeout(MODEL_TIMEOUT_MS);
  const expired = new Promise((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
  return Promise.race([classify(text, { signal }), expired]);
}

// Единственное место, где ответ модели проверяется перед отправкой на страницу.
async function triage(text) {
  try {
    const { topic, draft } = JSON.parse(await classifyWithTimeout(text));
    if (TOPICS.includes(topic) && isFilledString(draft)) return { status: "ready", topic, draft };
  } catch {
    // Таймаут, ошибка модели и битый JSON ведут к ручному разбору, как и неподходящий ответ.
  }
  return { status: "manual_review", topic: null, draft: null };
}

async function handleTriage(request, response) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const text = parseText(Buffer.concat(chunks).toString("utf8"));
  if (text === null) return json(response, 400, { status: "invalid_input" });
  return json(response, 200, await triage(text));
}

export const server = createServer(async (request, response) => {
  if (request.method === "GET" && request.url === "/") {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(html);
    return;
  }
  if (request.method !== "POST" || request.url !== "/api/triage") {
    return json(response, 404, { status: "not_found" });
  }
  try {
    await handleTriage(request, response);
  } catch {
    json(response, 500, { status: "server_error" });
  }
}).listen(Number(process.env.PORT || 3000), "127.0.0.1");
