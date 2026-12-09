const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const express = require("express");
const ExcelJS = require("exceljs");
const { GoogleSheetsStore } = require("./google-sheets-store.cjs");

const app = express();
const store = new GoogleSheetsStore();
const port = Number(process.env.API_PORT || 3001);
const adminToken = process.env.API_ADMIN_TOKEN;
const allowedOrigins = (process.env.CORS_ORIGINS || "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
const allowAllOrigins = allowedOrigins.includes("*");
const MAX_WHEEL_SLOTS = 12;
const PUZZLE_TIME_LIMIT_SECONDS = { 1: 30, 2: 45 };
const NEWS_IMAGE_ASSETS = {
  "asset:course-schedule-2026": {
    key: "course-schedule-2026",
    fileName: "cusc-course-schedule-2026.png",
  },
  "asset:big-bang-offer": {
    key: "big-bang-offer",
    fileName: "cusc-big-bang-offer.png",
  },
  "asset:iot-course": {
    key: "iot-course",
    fileName: "cusc-iot-course.png",
  },
};
const NEWS_IMAGE_FILES = Object.fromEntries(
  Object.values(NEWS_IMAGE_ASSETS).map((asset) => [
    asset.key,
    asset.fileName,
  ])
);
let writeQueue = Promise.resolve();

if (!adminToken || adminToken.length < 8) {
  throw new Error("API_ADMIN_TOKEN must be set to a secret of at least 8 characters.");
}
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("API_PORT must be a valid TCP port.");
}

function isLoopbackOrigin(origin) {
  if (!origin) return false;
  try {
    return ["localhost", "127.0.0.1", "::1", "[::1]"].includes(
      new URL(origin).hostname.toLowerCase()
    );
  } catch {
    return false;
  }
}

function normalizeText(value) {
  return typeof value === "string"
    ? value.normalize("NFC").replace(/\s+/gu, " ").trim()
    : "";
}

function googleDriveImageId(value) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    if (url.hostname !== "drive.google.com") return null;
    return (
      url.pathname.match(/^\/file\/d\/([^/]+)/)?.[1] ||
      url.searchParams.get("id")
    );
  } catch {
    return null;
  }
}

function googleDriveImageName(value) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    /^[a-z][a-z\d+.-]*:/i.test(value) ||
    value.startsWith("asset:")
  ) {
    return null;
  }
  return value.trim();
}

function normalizeSearch(value) {
  return normalizeText(value)
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/đ/giu, "d")
    .toLowerCase()
    .replace(/[%_\\]/g, "")
    .slice(0, 100);
}

function normalizePhone(value) {
  const phone = typeof value === "string" ? value.trim() : "";
  const normalized = phone.startsWith("+84") ? `0${phone.slice(3)}` : phone;
  return /^0[35789]\d{8}$/.test(normalized) ? normalized : "";
}

function parsePositiveInteger(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

function asBoolean(value) {
  return value === true || value === 1 || ["true", "1", "yes"].includes(String(value).toLowerCase());
}

function asNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function wheelPrizeQuantity(value) {
  if (value === "" || value === undefined || value === null) return null;
  const quantity = Number(value);
  if (!Number.isSafeInteger(quantity) || quantity < 0) {
    throw new Error("Số lượng quà trong cấu hình vòng quay không hợp lệ.");
  }
  return quantity;
}

function toIsoDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function requireAdmin(req, res, next) {
  const authorization = req.get("authorization") || "";
  const provided = authorization.startsWith("Bearer ")
    ? authorization.slice(7)
    : "";
  const expectedHash = crypto.createHash("sha256").update(adminToken).digest();
  const providedHash = crypto.createHash("sha256").update(provided).digest();
  if (!crypto.timingSafeEqual(expectedHash, providedHash)) {
    return res.status(401).json({ error: "Admin authentication required." });
  }
  next();
}

function rateLimit({ windowMs, max }) {
  const requestTimes = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const key = `${req.ip}:${req.path}`;
    const timestamps = (requestTimes.get(key) || []).filter(
      (timestamp) => now - timestamp < windowMs
    );
    if (timestamps.length >= max) {
      return res.status(429).json({ error: "Too many requests. Try again later." });
    }
    timestamps.push(now);
    requestTimes.set(key, timestamps);
    next();
  };
}

function handle(handler) {
  return (req, res, next) =>
    Promise.resolve(handler(req, res, next)).catch(next);
}

function serializeWrite(operation) {
  const result = writeQueue.then(operation);
  writeQueue = result.then(
    () => undefined,
    () => undefined
  );
  return result;
}

async function table(name) {
  return store.readTable(name);
}

async function save(name, rows) {
  return store.writeRows(name, rows);
}

async function saveTables(tables) {
  return store.writeTables(tables);
}

async function nextId(name, rows) {
  return (
    rows.reduce((maximum, row) => Math.max(maximum, asNumber(row.id)), 0) + 1
  );
}

function active(row) {
  return asBoolean(row.isActive);
}

function normalizeOaUrl(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("OA URL chưa đúng định dạng.");
  }
  if (
    url.protocol !== "https:" ||
    !["zalo.me", "oa.zalo.me"].includes(url.hostname) ||
    url.pathname === "/"
  ) {
    throw new Error("OA URL phải là đường dẫn HTTPS hợp lệ của Zalo.");
  }
  return url.toString();
}

function settingValue(settings, key) {
  return settings.find((row) => row.settingKey === key)?.settingValue || "";
}

async function putSetting(key, value) {
  const settings = await table("appSettings");
  const existing = settings.find((row) => row.settingKey === key);
  if (existing) existing.settingValue = String(value);
  else settings.push({ settingKey: key, settingValue: String(value) });
  await save("appSettings", settings);
}

async function deleteSetting(key) {
  const settings = (await table("appSettings")).filter(
    (row) => row.settingKey !== key
  );
  await save("appSettings", settings);
}

async function getWheelSpinLimit() {
  const settings = await table("appSettings");
  const value = Number(settingValue(settings, "lucky_wheel_spin_limit"));
  return Number.isSafeInteger(value) && value >= 1 && value <= 100
    ? value
    : 1;
}

async function getPuzzleConfig() {
  const [settings, imageRows] = await Promise.all([
    table("appSettings"),
    table("puzzleImages"),
  ]);
  const configuredCooldown = Number(
    settingValue(settings, "puzzle_replay_cooldown_seconds")
  );
  const cooldownSeconds =
    Number.isInteger(configuredCooldown) && configuredCooldown >= 0
      ? configuredCooldown
      : 600;
  const images = imageRows
    .filter(active)
    .sort((a, b) => asNumber(a.sortOrder) - asNumber(b.sortOrder))
    .map((image) => ({
      id: asNumber(image.id),
      name: image.name,
      url: `/api/game/puzzle/images/${image.id}`,
    }));
  const selectedImageId = parsePositiveInteger(
    settingValue(settings, "puzzle_selected_image_id")
  );
  return {
    cooldownSeconds,
    selectedImageId:
      selectedImageId && images.some((image) => image.id === selectedImageId)
        ? selectedImageId
        : null,
    images,
  };
}

async function getProfile(student) {
  const [provinces, schools, majors] = await Promise.all([
    table("provinces"),
    table("schools"),
    table("majors"),
  ]);
  const province = provinces.find(
    (row) => asNumber(row.id) === asNumber(student.provinceId)
  );
  const major = majors.find(
    (row) => asNumber(row.id) === asNumber(student.majorId)
  );
  const school = schools.find(
    (row) => asNumber(row.id) === asNumber(student.schoolId)
  );
  return {
    name: student.name,
    phone: student.phone,
    email: student.email,
    province: province?.name || "",
    school: school?.displayName || student.schoolOther || "",
    major: major?.name || "",
    createdAt: toIsoDate(student.consentedAt),
  };
}

function validateRegistration(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const name = normalizeText(body.name);
  const phone = normalizePhone(body.phone);
  const email =
    typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const zaloUserId =
    typeof body.zaloUserId === "string" ? body.zaloUserId.trim() : "";
  const provinceId = parsePositiveInteger(body.provinceId);
  const majorId = parsePositiveInteger(body.majorId);
  const schoolId =
    body.schoolId === null ? null : parsePositiveInteger(body.schoolId);
  const schoolOther = normalizeText(body.schoolOther);
  const exactlyOneSchool =
    (schoolId !== null && schoolOther.length === 0) ||
    (schoolId === null && schoolOther.length >= 3 && schoolOther.length <= 150);
  if (
    name.length < 2 ||
    name.length > 100 ||
    !phone ||
    email.length > 254 ||
    !/^[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(email) ||
    !zaloUserId ||
    zaloUserId.length > 64 ||
    !/^[\x20-\x7E]+$/.test(zaloUserId) ||
    !provinceId ||
    !majorId ||
    !exactlyOneSchool ||
    body.consent !== true
  ) {
    return null;
  }
  return {
    name,
    phone,
    email,
    zaloUserId,
    provinceId,
    majorId,
    schoolId,
    schoolOther: schoolId === null ? schoolOther : "",
  };
}

function getWheelSlots(prizes, games) {
  const wheelGame = games.find(
    (game) => game.code === "lucky_wheel" && active(game)
  );
  if (!wheelGame) return [];
  return prizes
    .filter(
      (prize) =>
        active(prize) && asNumber(prize.gameId) === asNumber(wheelGame.id)
    )
    .sort((a, b) => asNumber(a.sortOrder) - asNumber(b.sortOrder))
    .map((prize) => ({
      id: asNumber(prize.id),
      label: prize.label,
      isReward: asBoolean(prize.isReward),
      weight: Math.max(1, asNumber(prize.weight)),
      quantity: wheelPrizeQuantity(prize.quantity),
    }));
}

function getAvailableWheelSlots(prizes, games) {
  return getWheelSlots(prizes, games).filter(
    (slot) => !slot.isReward || slot.quantity === null || slot.quantity > 0
  );
}

function rewardRecord(play, games) {
  const game = games.find((item) => asNumber(item.id) === asNumber(play.gameId));
  return {
    id: asNumber(play.id),
    gameName: game?.name || "",
    reward: play.rewardLabel,
    receivedAt: toIsoDate(play.playedAt),
  };
}

function reportDate(value) {
  if (value === undefined || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return undefined;
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value
    ? undefined
    : value;
}

app.disable("x-powered-by");
app.use((req, res, next) => {
  const origin = req.get("origin");
  const localOrigin =
    process.env.NODE_ENV !== "production" && isLoopbackOrigin(origin);
  if (
    origin &&
    allowedOrigins.length &&
    !allowAllOrigins &&
    !allowedOrigins.includes(origin) &&
    !localOrigin
  ) {
    return res.status(403).json({ error: "Origin is not allowed." });
  }
  if (origin) {
    res.setHeader(
      "Access-Control-Allow-Origin",
      allowedOrigins.length && !allowAllOrigins ? origin : "*"
    );
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: "8mb", strict: true }));

app.get("/api/health", handle(async (_req, res) => {
  await store.getAccessToken();
  res.json({ status: "ok", database: "google-sheets" });
}));

app.get("/api/provinces", handle(async (_req, res) => {
  const rows = await table("provinces");
  res.json(
    rows.filter(active).sort((a, b) => asNumber(a.sortOrder) - asNumber(b.sortOrder))
      .map((row) => ({ id: asNumber(row.id), name: row.name }))
  );
}));

app.get("/api/schools", handle(async (req, res) => {
  const provinceId = parsePositiveInteger(req.query.provinceId);
  if (!provinceId) {
    return res.status(400).json({ error: "Vui lòng chọn tỉnh/thành hợp lệ." });
  }
  const query = normalizeSearch(req.query.q);
  const rows = await table("schools");
  res.json(
    rows
      .filter(
        (row) =>
          active(row) &&
          asNumber(row.provinceId) === provinceId &&
          (!query ||
            normalizeSearch(row.searchText || row.displayName).includes(query))
      )
      .sort((a, b) => a.displayName.localeCompare(b.displayName, "vi"))
      .slice(0, 30)
      .map((row) => ({
        id: asNumber(row.id),
        name: row.name,
        displayName: row.displayName,
      }))
  );
}));

app.get("/api/interests", handle(async (_req, res) => {
  const rows = await table("majors");
  res.json(
    rows.filter(active).sort((a, b) => a.name.localeCompare(b.name, "vi"))
      .map((row) => ({ id: asNumber(row.id), name: row.name }))
  );
}));

app.get("/api/news/images/:key", handle(async (req, res) => {
  if (!Object.hasOwn(NEWS_IMAGE_FILES, req.params.key)) {
    return res.status(404).json({ error: "Không tìm thấy ảnh." });
  }
  const fileName = NEWS_IMAGE_FILES[req.params.key];
  const filePath = path.join(__dirname, "..", "src", "static", fileName);
  const image = await fs.readFile(filePath);
  res.setHeader("Content-Type", "image/png");
  res.setHeader("Cache-Control", "public, max-age=86400");
  res.send(image);
}));

async function sendNewsDriveImage(res, driveFileId) {
  let response;
  try {
    response = await fetch(
      `https://drive.google.com/uc?export=view&id=${encodeURIComponent(driveFileId)}`
    );
  } catch (error) {
    console.error("Could not fetch the published Google Drive news image:", error);
    return res.status(502).json({ error: "Không tải được ảnh từ Google Drive." });
  }
  if (!response.ok) {
    console.error(
      `Google Drive news image request failed (${response.status}).`
    );
    return res.status(502).json({ error: "Google Drive không trả về ảnh." });
  }

  const contentType = response.headers
    .get("content-type")
    ?.split(";")[0]
    .trim()
    .toLowerCase();
  if (
    !["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"].includes(
      contentType
    )
  ) {
    return res.status(502).json({ error: "Link Drive không trỏ đến file ảnh." });
  }
  const contentLength = Number(response.headers.get("content-length"));
  const maxBytes = 10 * 1024 * 1024;
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return res.status(413).json({ error: "Ảnh tin tức vượt quá 10 MB." });
  }
  const reader = response.body?.getReader();
  if (!reader) {
    return res.status(502).json({ error: "Không đọc được ảnh từ Google Drive." });
  }
  const chunks = [];
  let totalBytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > maxBytes) {
      await reader.cancel();
      return res.status(413).json({ error: "Ảnh tin tức vượt quá 10 MB." });
    }
    chunks.push(Buffer.from(value));
  }
  if (totalBytes === 0) {
    return res.status(413).json({ error: "Ảnh tin tức vượt quá 10 MB." });
  }
  const image = Buffer.concat(chunks, totalBytes);

  res.setHeader("Content-Type", contentType);
  res.setHeader("Content-Length", image.length);
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.send(image);
}

app.get("/api/news/drive-images/by-name", handle(async (req, res) => {
  const imageName =
    typeof req.query.name === "string" ? req.query.name.trim() : "";
  if (!imageName || imageName.length > 255) {
    return res.status(400).json({ error: "Tên ảnh Google Drive không hợp lệ." });
  }
  const rows = await table("news");
  if (
    !rows.some(
      (row) =>
        asBoolean(row.isPublished) &&
        typeof row.imageUrl === "string" &&
        row.imageUrl.trim() === imageName
    )
  ) {
    return res.status(404).json({ error: "Không tìm thấy ảnh tin tức." });
  }

  let matches;
  try {
    matches = await store.findImagesByName(imageName);
  } catch (error) {
    console.error("Could not search Google Drive for a news image:", error);
    return res.status(502).json({
      error:
        "Không tìm được ảnh theo tên. Hãy chia sẻ file với Service Account và kiểm tra quyền Google Drive API.",
    });
  }
  if (matches.length === 0) {
    return res.status(404).json({
      error:
        "Không tìm thấy ảnh. Tên trong Sheet phải khớp tên file Drive và file cần được chia sẻ với Service Account.",
    });
  }
  if (matches.length > 1) {
    return res.status(409).json({
      error: "Có nhiều ảnh trùng tên trong Drive. Hãy đổi tên file để duy nhất.",
    });
  }
  return sendNewsDriveImage(res, matches[0].id);
}));

app.get("/api/news/drive-images/:id", handle(async (req, res) => {
  const driveFileId = req.params.id;
  if (!/^[A-Za-z0-9_-]{10,256}$/.test(driveFileId)) {
    return res.status(400).json({ error: "Mã ảnh Google Drive không hợp lệ." });
  }
  const rows = await table("news");
  const isPublishedNewsImage = rows.some(
    (row) =>
      asBoolean(row.isPublished) &&
      googleDriveImageId(row.imageUrl) === driveFileId
  );
  if (!isPublishedNewsImage) {
    return res.status(404).json({ error: "Không tìm thấy ảnh tin tức." });
  }
  return sendNewsDriveImage(res, driveFileId);
}));

app.get("/api/news", handle(async (req, res) => {
  const rows = await table("news");
  const apiBaseUrl =
    process.env.VITE_API_BASE_URL?.trim().replace(/\/+$/, "") ||
    `${req.protocol}://${req.get("host")}`;
  res.json(
    rows
      .filter(
        (row) =>
          asBoolean(row.isPublished) &&
          asNumber(row.id) > 0 &&
          normalizeText(row.title)
      )
      .map((row) => {
        const imageAlias =
          typeof row.imageUrl === "string" ? row.imageUrl.trim() : "";
        const asset = Object.hasOwn(NEWS_IMAGE_ASSETS, imageAlias)
          ? NEWS_IMAGE_ASSETS[imageAlias]
          : null;
        const driveFileId = googleDriveImageId(imageAlias);
        const driveImageName =
          !asset && !driveFileId ? googleDriveImageName(imageAlias) : null;
        return {
          id: asNumber(row.id),
          title: normalizeText(row.title),
          summary: normalizeText(row.summary) || null,
          content: typeof row.content === "string" ? row.content.trim() : "",
          imageUrl: asset
            ? `${apiBaseUrl}/api/news/images/${asset.key}`
            : driveFileId
              ? `${apiBaseUrl}/api/news/drive-images/${encodeURIComponent(driveFileId)}`
              : driveImageName
                ? `${apiBaseUrl}/api/news/drive-images/by-name?name=${encodeURIComponent(driveImageName)}`
                : imageAlias,
          publishedAt: toIsoDate(row.publishedAt),
          sortOrder: asNumber(row.sortOrder),
        };
      })
      .sort((a, b) => {
        const byDate =
          new Date(b.publishedAt || 0).getTime() -
          new Date(a.publishedAt || 0).getTime();
        return byDate || a.sortOrder - b.sortOrder;
      })
      .map(({ sortOrder: _sortOrder, ...article }) => article)
  );
}));

app.get("/api/games", handle(async (_req, res) => {
  const rows = await table("games");
  res.json(
    rows.filter(active).sort((a, b) => asNumber(a.sortOrder) - asNumber(b.sortOrder))
      .map((row) => ({
        id: asNumber(row.id),
        code: row.code,
        name: row.name,
        description: row.description || null,
        iconUrl: row.iconUrl || null,
        routePath: row.routePath,
      }))
  );
}));

app.get("/api/game/wheel", handle(async (_req, res) => {
  const [prizes, games] = await Promise.all([table("wheelPrizes"), table("games")]);
  res.json(getAvailableWheelSlots(prizes, games).map(({ weight: _weight, ...slot }) => slot));
}));

app.get("/api/game/puzzle/config", handle(async (_req, res) => {
  res.json(await getPuzzleConfig());
}));

app.get("/api/game/puzzle/images/:id", handle(async (req, res) => {
  const id = parsePositiveInteger(req.params.id);
  const images = await table("puzzleImages");
  const image = images.find((row) => asNumber(row.id) === id && active(row));
  if (!image) return res.status(404).json({ error: "Không tìm thấy ảnh." });
  const data = await store.readImage(image.driveFileId);
  res.setHeader("Content-Type", image.mimeType);
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.send(data);
}));

app.get("/api/game/puzzle/status", rateLimit({ windowMs: 60_000, max: 60 }), handle(async (req, res) => {
  const studentId = parsePositiveInteger(req.query.playerId);
  if (!studentId) return res.status(400).json({ error: "Mã học sinh không hợp lệ." });
  const cooldown = (await getPuzzleConfig()).cooldownSeconds;
  const now = Date.now();
  const allPlays = await table("puzzlePlays");
  let changed = false;
  for (const play of allPlays) {
    if (
      asNumber(play.studentId) === studentId &&
      play.status === "started" &&
      now - Date.parse(play.startedAt) >= PUZZLE_TIME_LIMIT_SECONDS[asNumber(play.level)] * 1000
    ) {
      play.status = "failed";
      play.completedAt = new Date(
        Date.parse(play.startedAt) +
          PUZZLE_TIME_LIMIT_SECONDS[asNumber(play.level)] * 1000
      ).toISOString();
      changed = true;
    }
  }
  if (changed) await serializeWrite(() => save("puzzlePlays", allPlays));
  const plays = allPlays.filter((play) => asNumber(play.studentId) === studentId);
  const latest = [1, 2].map((level) =>
    plays.filter((play) => asNumber(play.level) === level)
      .sort((a, b) => asNumber(b.id) - asNumber(a.id))[0]
  ).filter(Boolean);
  res.json({
    plays: latest.map((play) => ({
      id: asNumber(play.id),
      level: asNumber(play.level),
      status: play.status,
      startedAt: toIsoDate(play.startedAt),
      completedAt: toIsoDate(play.completedAt),
      retryAt: play.completedAt
        ? new Date(Date.parse(play.completedAt) + cooldown * 1000).toISOString()
        : null,
    })),
    completedLevels: [
      ...new Set(
        plays.filter((play) => play.status === "completed").map((play) => asNumber(play.level))
      ),
    ],
  });
}));

app.get("/api/players/:id/profile", handle(async (req, res) => {
  const studentId = parsePositiveInteger(req.params.id);
  const students = await table("students");
  const student = students.find((row) => asNumber(row.id) === studentId);
  if (!student) return res.status(404).json({ error: "Không tìm thấy hồ sơ." });
  res.json(await getProfile(student));
}));

app.post("/api/game/puzzle/plays", rateLimit({ windowMs: 60_000, max: 20 }), handle(async (req, res) => {
  const studentId = parsePositiveInteger(req.body?.playerId);
  const level = Number(req.body?.level);
  if (!studentId || (level !== 1 && level !== 2)) {
    return res.status(400).json({ error: "Cấp độ không hợp lệ." });
  }
  const play = await serializeWrite(async () => {
    const [students, plays] = await Promise.all([
      table("students"),
      table("puzzlePlays"),
    ]);
    if (!students.some((row) => asNumber(row.id) === studentId)) {
      return { error: "Không tìm thấy học sinh.", status: 404 };
    }
    const now = Date.now();
    let updated = false;
    for (const oldPlay of plays) {
      const limit = PUZZLE_TIME_LIMIT_SECONDS[asNumber(oldPlay.level)] * 1000;
      if (
        asNumber(oldPlay.studentId) === studentId &&
        oldPlay.status === "started" &&
        now - Date.parse(oldPlay.startedAt) >= limit
      ) {
        oldPlay.status = "failed";
        oldPlay.completedAt = new Date(Date.parse(oldPlay.startedAt) + limit).toISOString();
        updated = true;
      }
    }
    const cooldown = (await getPuzzleConfig()).cooldownSeconds;
    const previous = plays
      .filter((row) => asNumber(row.studentId) === studentId && asNumber(row.level) === level)
      .sort((a, b) => asNumber(b.id) - asNumber(a.id))[0];
    if (previous?.status === "started") {
      return { error: "Lượt chơi này chưa kết thúc.", status: 409 };
    }
    if (
      previous?.completedAt &&
      Date.now() < Date.parse(previous.completedAt) + cooldown * 1000
    ) {
      const retryAt = new Date(Date.parse(previous.completedAt) + cooldown * 1000);
      return {
        error: `Bạn cần chờ thêm ${Math.ceil((retryAt.getTime() - Date.now()) / 1000)} giây để chơi lại.`,
        retryAt: retryAt.toISOString(),
        status: 409,
      };
    }
    if (
      level === 2 &&
      !plays.some(
        (row) =>
          asNumber(row.studentId) === studentId &&
          asNumber(row.level) === 1 &&
          row.status === "completed"
      )
    ) {
      return { error: "Bạn cần hoàn thành cấp 1 trước khi chơi cấp 2.", status: 403 };
    }
    const id = await nextId("puzzlePlays", plays);
    const startedAt = new Date().toISOString();
    const newPlay = {
      id,
      studentId,
      level,
      status: "started",
      startedAt,
      completedAt: "",
    };
    plays.push(newPlay);
    if (updated || newPlay) await save("puzzlePlays", plays);
    return {
      id,
      level,
      status: "started",
      startedAt,
      completedAt: null,
      retryAt: null,
      statusCode: 201,
    };
  });
  if (play.status !== undefined && play.status !== "started") {
    return res.status(play.status).json({
      error: play.error,
      ...(play.retryAt ? { retryAt: play.retryAt } : {}),
    });
  }
  const statusCode = play.statusCode || 201;
  delete play.statusCode;
  res.status(statusCode).json(play);
}));

app.post("/api/game/puzzle/complete", rateLimit({ windowMs: 60_000, max: 20 }), handle(async (req, res) => {
  const studentId = parsePositiveInteger(req.body?.playerId);
  const level = Number(req.body?.level);
  const playId = parsePositiveInteger(req.body?.playId);
  const solution = req.body?.solution;
  const pieceCount = level === 1 ? 9 : level === 2 ? 12 : 0;
  if (
    !studentId ||
    !playId ||
    !pieceCount ||
    !Array.isArray(solution) ||
    solution.length !== pieceCount ||
    solution.some((piece, index) => piece !== index)
  ) {
    return res.status(400).json({ error: "Kết quả ghép hình không hợp lệ." });
  }
  const result = await serializeWrite(async () => {
    const [students, plays] = await Promise.all([
      table("students"),
      table("puzzlePlays"),
    ]);
    if (!students.some((row) => asNumber(row.id) === studentId)) {
      return { error: "Không tìm thấy học sinh.", code: 404 };
    }
    const play = plays.find(
      (row) =>
        asNumber(row.id) === playId &&
        asNumber(row.studentId) === studentId &&
        asNumber(row.level) === level
    );
    if (!play || play.status !== "started") {
      return { error: "Lượt chơi này không còn hiệu lực.", code: 409 };
    }
    const elapsed = Date.now() - Date.parse(play.startedAt);
    const limit = PUZZLE_TIME_LIMIT_SECONDS[level] * 1000;
    if (elapsed >= limit) {
      play.status = "failed";
      play.completedAt = new Date(Date.parse(play.startedAt) + limit).toISOString();
      await save("puzzlePlays", plays);
      return { error: "Bạn đã hết thời gian của cấp độ này.", code: 409 };
    }
    play.status = "completed";
    play.completedAt = new Date().toISOString();
    await save("puzzlePlays", plays);
    const cooldown = (await getPuzzleConfig()).cooldownSeconds;
    return {
      id: asNumber(play.id),
      level: asNumber(play.level),
      status: play.status,
      startedAt: toIsoDate(play.startedAt),
      completedAt: toIsoDate(play.completedAt),
      retryAt: new Date(Date.parse(play.completedAt) + cooldown * 1000).toISOString(),
    };
  });
  if (result.code) {
    const code = result.code;
    delete result.code;
    return res.status(code).json(result);
  }
  res.json(result);
}));

app.get("/api/game/spins/status", handle(async (req, res) => {
  const studentId = parsePositiveInteger(req.query.playerId);
  if (!studentId) return res.status(400).json({ error: "Mã học sinh không hợp lệ." });
  const [plays, games, limit] = await Promise.all([
    table("gamePlays"),
    table("games"),
    getWheelSpinLimit(),
  ]);
  const wheel = games.find((game) => game.code === "lucky_wheel");
  const count =
    wheel
      ? plays.filter(
          (play) =>
            asNumber(play.studentId) === studentId &&
            asNumber(play.gameId) === asNumber(wheel.id)
        ).length
      : 0;
  res.json({
    used: count >= limit,
    count,
    limit,
    remaining: Math.max(0, limit - count),
  });
}));

app.get("/api/players/:id/rewards", rateLimit({ windowMs: 60_000, max: 60 }), handle(async (req, res) => {
  const studentId = parsePositiveInteger(req.params.id);
  if (!studentId) return res.status(400).json({ error: "Mã người chơi không hợp lệ." });
  const [plays, games] = await Promise.all([table("gamePlays"), table("games")]);
  res.json(
    plays
      .filter((play) => asNumber(play.studentId) === studentId && play.rewardLabel)
      .sort((a, b) => Date.parse(b.playedAt) - Date.parse(a.playedAt))
      .map((play) => rewardRecord(play, games))
  );
}));

app.post("/api/players/login-by-phone", rateLimit({ windowMs: 60_000, max: 10 }), handle(async (req, res) => {
  const phone = normalizePhone(req.body?.phone);
  if (!phone) return res.status(400).json({ error: "Số điện thoại không hợp lệ." });
  const student = (await table("students")).find((row) => row.phone === phone);
  if (!student) {
    return res.status(404).json({
      error: "Chưa tìm thấy tài khoản đăng ký bằng số điện thoại này.",
    });
  }
  res.json({ id: asNumber(student.id), profile: await getProfile(student) });
}));

app.post("/api/players", rateLimit({ windowMs: 60_000, max: 5 }), handle(async (req, res) => {
  const localTestId =
    typeof req.body?.zaloUserId === "string" &&
    req.body.zaloUserId.startsWith("local-dev:");
  const localTestOrigin =
    process.env.NODE_ENV !== "production" && isLoopbackOrigin(req.get("origin"));
  if (
    localTestId &&
    !localTestOrigin &&
    process.env.ALLOW_ZALO_TEST_REGISTRATIONS !== "true"
  ) {
    return res.status(403).json({ error: "API chưa bật chế độ ghi hồ sơ ID kiểm thử." });
  }
  const student = validateRegistration(req.body);
  if (!student) return res.status(400).json({ error: "Thông tin đăng ký không hợp lệ." });

  const result = await serializeWrite(async () => {
    const [students, provinces, schools, majors, settings] = await Promise.all([
      table("students"),
      table("provinces"),
      table("schools"),
      table("majors"),
      table("appSettings"),
    ]);
    if (students.some((row) => row.phone === student.phone)) {
      return { error: "Số điện thoại này đã được đăng ký trước đó.", code: 409 };
    }
    if (students.some((row) => row.zaloUserId === student.zaloUserId)) {
      return { error: "Tài khoản Zalo này đã được đăng ký trước đó.", code: 409 };
    }
    const province = provinces.find(
      (row) => asNumber(row.id) === student.provinceId && active(row)
    );
    const major = majors.find(
      (row) => asNumber(row.id) === student.majorId && active(row)
    );
    if (!province) return { error: "Tỉnh/thành đã chọn không khả dụng.", code: 400 };
    if (!major) return { error: "Ngành quan tâm đã chọn không khả dụng.", code: 400 };
    const school =
      student.schoolId === null
        ? null
        : schools.find(
            (row) =>
              asNumber(row.id) === student.schoolId &&
              asNumber(row.provinceId) === student.provinceId &&
              active(row)
          );
    if (student.schoolId !== null && !school) {
      return {
        error: "Trường đã chọn không thuộc tỉnh/thành hoặc không còn khả dụng.",
        code: 400,
      };
    }
    const createdAt = new Date().toISOString();
    const id = await nextId("students", students);
    const savedStudent = {
      id,
      ...student,
      consentedAt: createdAt,
      isFollowingOa: false,
    };
    students.push(savedStudent);
    await save("students", students);
    let oaUrl = null;
    try {
      oaUrl = normalizeOaUrl(settingValue(settings, "recruitment_oa_url"));
    } catch (error) {
      console.warn("Configured recruitment OA URL is invalid:", error.message);
    }
    return {
      id,
      createdAt,
      oaUrl,
      profile: {
        name: student.name,
        phone: student.phone,
        email: student.email,
        province: province.name,
        school: school?.displayName || student.schoolOther,
        major: major.name,
        createdAt,
      },
    };
  });
  if (result.code) {
    const code = result.code;
    delete result.code;
    return res.status(code).json(result);
  }
  res.status(201).json(result);
}));

app.post("/api/game/spins", rateLimit({ windowMs: 60_000, max: 20 }), handle(async (req, res) => {
  const studentId = parsePositiveInteger(req.body?.playerId);
  if (!studentId) return res.status(400).json({ error: "Mã học sinh không hợp lệ." });
  const result = await serializeWrite(async () => {
    const [students, games, prizes, plays] = await Promise.all([
      table("students"),
      table("games"),
      table("wheelPrizes"),
      table("gamePlays"),
    ]);
    const student = students.find((row) => asNumber(row.id) === studentId);
    if (!student) return { error: "Không tìm thấy học sinh.", code: 404 };
    const game = games.find((row) => row.code === "lucky_wheel" && active(row));
    if (!game) return { error: "Trò chơi hiện không khả dụng.", code: 503 };
    const limit = await getWheelSpinLimit();
    const spinCount = plays.filter(
      (play) =>
        asNumber(play.studentId) === studentId &&
        asNumber(play.gameId) === asNumber(game.id)
    ).length;
    if (spinCount >= limit) {
      return {
        error: `Bạn đã sử dụng hết ${limit} lượt quay.`,
        code: 409,
      };
    }
    const wheel = getAvailableWheelSlots(prizes, games);
    if (wheel.length < 2) {
      return { error: "Vòng quay không còn đủ 2 ô khả dụng.", code: 503 };
    }
    const totalWeight = wheel.reduce((sum, slot) => sum + slot.weight, 0);
    let ticket = crypto.randomInt(totalWeight);
    let slotIndex = 0;
    for (const [index, slot] of wheel.entries()) {
      ticket -= slot.weight;
      if (ticket < 0) {
        slotIndex = index;
        break;
      }
    }
    const selected = wheel[slotIndex];
    if (selected.isReward && selected.quantity !== null) {
      selected.quantity -= 1;
      const selectedPrize = prizes.find(
        (prize) => asNumber(prize.id) === selected.id
      );
      if (!selectedPrize) {
        throw new Error("Không tìm thấy phần thưởng được chọn.");
      }
      selectedPrize.quantity = selected.quantity;
    }
    const playedAt = new Date().toISOString();
    const id = await nextId("gamePlays", plays);
    plays.push({
      id,
      studentId,
      gameId: asNumber(game.id),
      wheelPrizeId: selected.id,
      resultLabel: selected.label,
      rewardLabel: selected.isReward ? selected.label : "",
      playedAt,
    });
    await saveTables({ wheelPrizes: prizes, gamePlays: plays });
    return {
      slotId: selected.id,
      slotIndex,
      reward: selected.isReward ? selected.label : null,
      createdAt: playedAt,
      wheel: wheel.map(({ weight: _weight, ...slot }) => slot),
    };
  });
  if (result.code) {
    const code = result.code;
    delete result.code;
    return res.status(code).json(result);
  }
  res.status(201).json(result);
}));

app.post("/api/zalo/phone", rateLimit({ windowMs: 60_000, max: 10 }), handle(async (req, res) => {
  const accessToken = typeof req.body?.accessToken === "string" ? req.body.accessToken : "";
  const code = typeof req.body?.code === "string" ? req.body.code : "";
  if (!accessToken || !code || !process.env.ZALO_SECRET_KEY) {
    return res.status(503).json({ error: "Dịch vụ lấy số điện thoại chưa được cấu hình." });
  }
  const response = await fetch("https://graph.zalo.me/v2.0/me/info", {
    headers: {
      access_token: accessToken,
      code,
      secret_key: process.env.ZALO_SECRET_KEY,
    },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) return res.status(502).json({ error: "Không thể xác minh số điện thoại với Zalo." });
  const data = await response.json();
  const phone = normalizePhone(data?.data?.number);
  if (!phone) return res.status(502).json({ error: "Zalo trả về số điện thoại không hợp lệ." });
  res.json({ phone });
}));

app.get("/api/admin/interests", requireAdmin, handle(async (_req, res) => {
  const rows = await table("majors");
  res.json(
    rows.filter(active).sort((a, b) => a.name.localeCompare(b.name, "vi"))
      .map((row) => ({ id: asNumber(row.id), name: row.name }))
  );
}));

app.post("/api/admin/interests", requireAdmin, handle(async (req, res) => {
  const name = normalizeText(req.body?.name);
  if (name.length < 2 || name.length > 100) {
    return res.status(400).json({ error: "Tên ngành cần từ 2 đến 100 ký tự." });
  }
  const result = await serializeWrite(async () => {
    const majors = await table("majors");
    const existing = majors.find(
      (row) => row.name.toLocaleLowerCase() === name.toLocaleLowerCase()
    );
    if (existing && active(existing)) {
      return { error: "Ngành quan tâm này đã tồn tại.", code: 409 };
    }
    if (existing) {
      existing.isActive = true;
      await save("majors", majors);
      return { id: asNumber(existing.id), name };
    }
    const id = await nextId("majors", majors);
    majors.push({ id, name, isActive: true, sortOrder: majors.length });
    await save("majors", majors);
    return { id, name };
  });
  if (result.code) {
    const code = result.code;
    delete result.code;
    return res.status(code).json(result);
  }
  res.status(201).json(result);
}));

app.put("/api/admin/interests/:id", requireAdmin, handle(async (req, res) => {
  const id = parsePositiveInteger(req.params.id);
  const name = normalizeText(req.body?.name);
  if (!id || name.length < 2 || name.length > 100) {
    return res.status(400).json({ error: "Thông tin ngành quan tâm không hợp lệ." });
  }
  const result = await serializeWrite(async () => {
    const majors = await table("majors");
    if (
      majors.some(
        (row) =>
          asNumber(row.id) !== id &&
          row.name.toLocaleLowerCase() === name.toLocaleLowerCase()
      )
    ) {
      return { error: "Ngành quan tâm này đã tồn tại.", code: 409 };
    }
    const major = majors.find((row) => asNumber(row.id) === id && active(row));
    if (!major) return { error: "Không tìm thấy ngành quan tâm.", code: 404 };
    major.name = name;
    await save("majors", majors);
    return { id, name };
  });
  if (result.code) {
    const code = result.code;
    delete result.code;
    return res.status(code).json(result);
  }
  res.json(result);
}));

app.delete("/api/admin/interests/:id", requireAdmin, handle(async (req, res) => {
  const id = parsePositiveInteger(req.params.id);
  if (!id) return res.status(400).json({ error: "Mã ngành quan tâm không hợp lệ." });
  const result = await serializeWrite(async () => {
    const majors = await table("majors");
    const major = majors.find((row) => asNumber(row.id) === id && active(row));
    if (!major) return false;
    major.isActive = false;
    await save("majors", majors);
    return true;
  });
  if (!result) return res.status(404).json({ error: "Không tìm thấy ngành quan tâm." });
  res.json({ deleted: true });
}));

app.get("/api/admin/oa", requireAdmin, handle(async (_req, res) => {
  const settings = await table("appSettings");
  res.json({ oaUrl: settingValue(settings, "recruitment_oa_url") || null });
}));

app.put("/api/admin/oa", requireAdmin, handle(async (req, res) => {
  let oaUrl;
  try {
    oaUrl = normalizeOaUrl(req.body?.oaUrl);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
  if (!oaUrl) return res.status(400).json({ error: "Vui lòng nhập OA URL." });
  await serializeWrite(() => putSetting("recruitment_oa_url", oaUrl));
  res.json({ oaUrl });
}));

app.get("/api/admin/puzzle/config", requireAdmin, handle(async (_req, res) => {
  res.json(await getPuzzleConfig());
}));

app.get("/api/admin/puzzle/drive-images", requireAdmin, handle(async (_req, res) => {
  try {
    const [files, images] = await Promise.all([
      store.listFolderImages(),
      table("puzzleImages"),
    ]);
    const importedFileIds = new Set(
      images.filter(active).map((image) => image.driveFileId)
    );
    res.json(
      files.map((file) => ({
        ...file,
        inSheet: importedFileIds.has(file.id),
      }))
    );
  } catch (error) {
    console.error("Could not list puzzle images from Google Drive:", error);
    const message = error instanceof Error ? error.message : "";
    if (message.includes("GOOGLE_DRIVE_FOLDER_ID")) {
      return res.status(503).json({
        error: "Máy chủ chưa cấu hình thư mục Google Drive (GOOGLE_DRIVE_FOLDER_ID).",
      });
    }
    if (message.startsWith("Google authentication failed")) {
      return res.status(502).json({
        error:
          "Google không xác thực được tài khoản dịch vụ. Kiểm tra khóa service account trên máy chủ.",
      });
    }
    const driveStatus = message.match(/Google Drive listing failed \((\d{3})\)/)?.[1];
    if (driveStatus === "403" || driveStatus === "404") {
      return res.status(502).json({
        error:
          "Không thể đọc thư mục Google Drive. Kiểm tra GOOGLE_DRIVE_FOLDER_ID và quyền truy cập của service account.",
      });
    }
    return res.status(502).json({
      error:
        "Không tải được danh sách ảnh Google Drive. Kiểm tra cấu hình Drive và nhật ký máy chủ.",
    });
  }
}));

app.post("/api/admin/puzzle/drive-images/import", requireAdmin, handle(async (req, res) => {
  const ids = req.body?.ids;
  if (
    !Array.isArray(ids) ||
    ids.length < 1 ||
    ids.length > 100 ||
    ids.some((id) => typeof id !== "string" || !id.trim() || id.length > 256)
  ) {
    return res.status(400).json({ error: "Danh sách ảnh Google Drive không hợp lệ." });
  }
  const uniqueIds = [...new Set(ids)];
  const driveImages = await store.listFolderImages();
  const selectedImages = uniqueIds.map((id) =>
    driveImages.find((image) => image.id === id)
  );
  if (selectedImages.some((image) => !image)) {
    return res.status(400).json({
      error: "Có ảnh không thuộc thư mục Drive đã cấu hình hoặc không còn tồn tại.",
    });
  }
  if (selectedImages.some((image) => image.sizeBytes > 5 * 1024 * 1024)) {
    return res.status(400).json({ error: "Dung lượng mỗi ảnh tối đa 5 MB." });
  }

  const importedCount = await serializeWrite(async () => {
    const images = await table("puzzleImages");
    let count = 0;
    for (const file of selectedImages) {
      let image = images.find((row) => row.driveFileId === file.id);
      if (image && active(image)) continue;
      if (image) {
        image.isActive = true;
        image.name = normalizeText(file.name).slice(0, 100);
        image.mimeType = file.mimeType;
      } else {
        image = {
          id: await nextId("puzzleImages", images),
          name: normalizeText(file.name).slice(0, 100),
          mimeType: file.mimeType,
          driveFileId: file.id,
          isActive: true,
          sortOrder: images.length,
        };
        images.push(image);
      }
      count += 1;
    }
    await save("puzzleImages", images);
    return count;
  });
  res.status(201).json({
    importedCount,
    config: await getPuzzleConfig(),
  });
}));

app.put("/api/admin/puzzle/config", requireAdmin, handle(async (req, res) => {
  const cooldownSeconds = Number(req.body?.cooldownSeconds);
  const selectedImageId = req.body?.selectedImageId;
  if (
    !Number.isInteger(cooldownSeconds) ||
    cooldownSeconds < 0 ||
    cooldownSeconds > 86400
  ) {
    return res.status(400).json({ error: "Thời gian chơi lại không hợp lệ." });
  }
  const normalizedImageId =
    selectedImageId === null ? null : parsePositiveInteger(selectedImageId);
  if (selectedImageId !== null) {
    const images = await table("puzzleImages");
    if (
      !normalizedImageId ||
      !images.some(
        (row) => asNumber(row.id) === normalizedImageId && active(row)
      )
    ) {
      return res.status(400).json({ error: "Ảnh mẫu không tồn tại." });
    }
  }
  await serializeWrite(async () => {
    const settings = await table("appSettings");
    const update = (key, value) => {
      const current = settings.find((row) => row.settingKey === key);
      if (value === null) {
        return current ? settings.splice(settings.indexOf(current), 1) : null;
      }
      if (current) current.settingValue = String(value);
      else settings.push({ settingKey: key, settingValue: String(value) });
      return null;
    };
    update("puzzle_replay_cooldown_seconds", cooldownSeconds);
    update("puzzle_selected_image_id", normalizedImageId);
    await save("appSettings", settings);
  });
  res.json(await getPuzzleConfig());
}));

app.post("/api/admin/puzzle/images", requireAdmin, handle(async (req, res) => {
  const name = normalizeText(req.body?.name);
  const dataUrl = typeof req.body?.dataUrl === "string" ? req.body.dataUrl : "";
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\r\n]+)$/.exec(dataUrl);
  if (!name || name.length > 100) return res.status(400).json({ error: "Tên ảnh không hợp lệ." });
  if (!match) return res.status(400).json({ error: "Chỉ hỗ trợ ảnh PNG, JPG hoặc WEBP." });
  const buffer = Buffer.from(match[2].replace(/[\r\n]/g, ""), "base64");
  if (!buffer.length || buffer.length > 5 * 1024 * 1024) {
    return res.status(400).json({ error: "Dung lượng ảnh tối đa 5 MB." });
  }
  let uploaded;
  try {
    uploaded = await store.uploadImage(name, match[1], buffer);
  } catch (error) {
    console.error("Puzzle image upload to Google Drive failed:", error);
    const message = error instanceof Error ? error.message : "";
    if (message.includes("GOOGLE_DRIVE_FOLDER_ID")) {
      return res.status(503).json({
        error: "Máy chủ chưa cấu hình thư mục Google Drive (GOOGLE_DRIVE_FOLDER_ID).",
      });
    }
    if (
      message.startsWith("Google authentication failed") ||
      message.startsWith("Google auth")
    ) {
      return res.status(502).json({
        error:
          "Google không xác thực được tài khoản dịch vụ. Kiểm tra khóa service account trên máy chủ.",
      });
    }
    const driveStatus = message.match(/Google Drive upload failed \((\d{3})\)/)?.[1];
    if (driveStatus === "403") {
      if (/service accounts do not have storage quota/i.test(message)) {
        return res.status(502).json({
          error:
            "Tài khoản dịch vụ không có dung lượng Google Drive để lưu ảnh. Hãy dùng thư mục trong Shared Drive, thêm tài khoản dịch vụ vào Shared Drive với quyền Người đóng góp trở lên, rồi cập nhật GOOGLE_DRIVE_FOLDER_ID. Nếu không có Shared Drive, cần dùng OAuth của tài khoản Google có dung lượng.",
        });
      }
      return res.status(502).json({
        error:
          "Google Drive từ chối quyền ghi. Hãy bật Drive API và cấp quyền chỉnh sửa thư mục cho service account.",
      });
    }
    if (driveStatus === "404") {
      return res.status(502).json({
        error:
          "Không tìm thấy thư mục Google Drive hoặc service account chưa được chia sẻ thư mục.",
      });
    }
    if (driveStatus) {
      return res.status(502).json({
        error: `Google Drive từ chối tải ảnh (HTTP ${driveStatus}). Kiểm tra cấu hình thư mục và quyền service account.`,
      });
    }
    if (
      error instanceof TypeError &&
      /fetch failed|network/i.test(message)
    ) {
      return res.status(502).json({
        error: "Máy chủ không kết nối được Google Drive. Kiểm tra kết nối mạng của backend.",
      });
    }
    return res.status(502).json({
      error:
        "Không tải được ảnh lên Google Drive. Kiểm tra cấu hình backend và nhật ký máy chủ.",
    });
  }
  let result;
  try {
    result = await serializeWrite(async () => {
      const images = await table("puzzleImages");
      const id = await nextId("puzzleImages", images);
      images.push({
        id,
        name,
        mimeType: match[1],
        driveFileId: uploaded,
        isActive: true,
        sortOrder: images.length,
      });
      await save("puzzleImages", images);
      return id;
    });
  } catch (error) {
    console.error("Puzzle image metadata could not be saved:", error);
    return res.status(500).json({
      error:
        "Ảnh đã lên Google Drive nhưng không lưu được danh sách ảnh vào Google Sheets. Kiểm tra quyền chỉnh sửa trang tính.",
    });
  }
  res.status(201).json({
    id: result,
    name,
    url: `/api/game/puzzle/images/${result}`,
    config: await getPuzzleConfig(),
  });
}));

app.delete("/api/admin/puzzle/images/:id", requireAdmin, handle(async (req, res) => {
  const id = parsePositiveInteger(req.params.id);
  if (!id) return res.status(400).json({ error: "Mã ảnh không hợp lệ." });
  const deleted = await serializeWrite(async () => {
    const images = await table("puzzleImages");
    const image = images.find((row) => asNumber(row.id) === id && active(row));
    if (!image) return false;
    image.isActive = false;
    await save("puzzleImages", images);
    const settings = await table("appSettings");
    if (Number(settingValue(settings, "puzzle_selected_image_id")) === id) {
      await deleteSetting("puzzle_selected_image_id");
    }
    return true;
  });
  if (!deleted) return res.status(404).json({ error: "Không tìm thấy ảnh." });
  res.json({ deleted: true, config: await getPuzzleConfig() });
}));

app.get("/api/admin/wheel/settings", requireAdmin, handle(async (_req, res) => {
  res.json({ limit: await getWheelSpinLimit() });
}));

app.put("/api/admin/wheel/settings", requireAdmin, handle(async (req, res) => {
  const limit = Number(req.body?.limit);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    return res.status(400).json({ error: "Giới hạn lượt quay không hợp lệ." });
  }
  await serializeWrite(() => putSetting("lucky_wheel_spin_limit", limit));
  res.json({ limit });
}));

app.get("/api/admin/wheel", requireAdmin, handle(async (_req, res) => {
  const [prizes, games] = await Promise.all([
    table("wheelPrizes"),
    table("games"),
  ]);
  res.json(getWheelSlots(prizes, games).map(({ weight: _weight, ...slot }) => slot));
}));

app.post("/api/admin/wheel", requireAdmin, handle(async (req, res) => {
  const label = normalizeText(req.body?.label);
  const isReward = req.body?.isReward;
  const quantity = req.body?.quantity;
  if (
    !label ||
    label.length > 100 ||
    typeof isReward !== "boolean" ||
    (isReward &&
      quantity !== null &&
      quantity !== undefined &&
      (!Number.isSafeInteger(quantity) || quantity < 0))
  ) {
    return res.status(400).json({ error: "Tên ô và loại kết quả không hợp lệ." });
  }
  const result = await serializeWrite(async () => {
    const [games, prizes] = await Promise.all([table("games"), table("wheelPrizes")]);
    const game = games.find((row) => row.code === "lucky_wheel" && active(row));
    if (!game) return { error: "Trò chơi vòng quay chưa được cấu hình.", code: 503 };
    const current = prizes.filter(
      (row) => active(row) && asNumber(row.gameId) === asNumber(game.id)
    );
    if (current.length >= MAX_WHEEL_SLOTS) {
      return { error: `Vòng quay chỉ hỗ trợ tối đa ${MAX_WHEEL_SLOTS} ô.`, code: 400 };
    }
    const id = await nextId("wheelPrizes", prizes);
    prizes.push({
      id,
      gameId: asNumber(game.id),
      label,
      isReward,
      quantity: isReward ? quantity ?? null : null,
      weight: 1,
      sortOrder: current.length,
      isActive: true,
    });
    await save("wheelPrizes", prizes);
    return { id, label, isReward, quantity: isReward ? quantity ?? null : null };
  });
  if (result.code) {
    const code = result.code;
    delete result.code;
    return res.status(code).json(result);
  }
  res.status(201).json(result);
}));

app.put("/api/admin/wheel/:id", requireAdmin, handle(async (req, res) => {
  const id = parsePositiveInteger(req.params.id);
  const label = normalizeText(req.body?.label);
  const isReward = req.body?.isReward;
  const quantity = req.body?.quantity;
  if (
    !id ||
    !label ||
    label.length > 100 ||
    typeof isReward !== "boolean" ||
    (isReward &&
      quantity !== null &&
      quantity !== undefined &&
      (!Number.isSafeInteger(quantity) || quantity < 0))
  ) {
    return res.status(400).json({ error: "Thông tin ô vòng quay không hợp lệ." });
  }
  const result = await serializeWrite(async () => {
    const [prizes, games] = await Promise.all([table("wheelPrizes"), table("games")]);
    const game = games.find((row) => row.code === "lucky_wheel" && active(row));
    const prize = prizes.find(
      (row) =>
        asNumber(row.id) === id &&
        active(row) &&
        game &&
        asNumber(row.gameId) === asNumber(game.id)
    );
    if (!prize) return false;
    const nextQuantity = !isReward
      ? null
      : quantity === undefined
      ? asBoolean(prize.isReward)
        ? wheelPrizeQuantity(prize.quantity)
        : null
      : quantity;
    prize.label = label;
    prize.isReward = isReward;
    prize.quantity = nextQuantity;
    await save("wheelPrizes", prizes);
    return nextQuantity;
  });
  if (result === false) {
    return res.status(404).json({ error: "Không tìm thấy ô vòng quay." });
  }
  res.json({ id, label, isReward, quantity: result });
}));

app.delete("/api/admin/wheel/:id", requireAdmin, handle(async (req, res) => {
  const id = parsePositiveInteger(req.params.id);
  if (!id) return res.status(400).json({ error: "Mã ô vòng quay không hợp lệ." });
  const result = await serializeWrite(async () => {
    const [games, prizes] = await Promise.all([table("games"), table("wheelPrizes")]);
    const game = games.find((row) => row.code === "lucky_wheel" && active(row));
    if (!game) return { code: 503, error: "Trò chơi vòng quay chưa được cấu hình." };
    const activePrizes = prizes.filter(
      (row) => active(row) && asNumber(row.gameId) === asNumber(game.id)
    );
    if (activePrizes.length <= 2) {
      return { code: 400, error: "Vòng quay cần giữ ít nhất 2 ô." };
    }
    const prize = activePrizes.find((row) => asNumber(row.id) === id);
    if (!prize) return { code: 404, error: "Không tìm thấy ô vòng quay." };
    prize.isActive = false;
    await save("wheelPrizes", prizes);
    return { deleted: true };
  });
  if (result.code) {
    const code = result.code;
    delete result.code;
    return res.status(code).json(result);
  }
  res.json(result);
}));

async function getAdminPlayers() {
  const [students, provinces, schools, majors, games, gamePlays] =
    await Promise.all([
      table("students"),
      table("provinces"),
      table("schools"),
      table("majors"),
      table("games"),
      table("gamePlays"),
    ]);
  return students.map((student) => {
    const province = provinces.find(
      (row) => asNumber(row.id) === asNumber(student.provinceId)
    );
    const school = schools.find(
      (row) => asNumber(row.id) === asNumber(student.schoolId)
    );
    const major = majors.find(
      (row) => asNumber(row.id) === asNumber(student.majorId)
    );
    const wheel = games.find((game) => game.code === "lucky_wheel");
    const plays = gamePlays
      .filter(
        (play) =>
          asNumber(play.studentId) === asNumber(student.id) &&
          (!wheel || asNumber(play.gameId) === asNumber(wheel.id))
      )
      .sort((a, b) => Date.parse(b.playedAt) - Date.parse(a.playedAt));
    const latest = plays[0];
    return {
      id: String(student.id),
      name: student.name,
      phone: student.phone,
      email: student.email,
      province: province?.name || "",
      school: school?.displayName || student.schoolOther || "",
      major: major?.name || "",
      interest: major?.name || "",
      isFollowingOa: asBoolean(student.isFollowingOa),
      createdAt: toIsoDate(student.consentedAt),
      spinCount: plays.length ? 1 : 0,
      rewardCount: plays.filter((play) => Boolean(play.rewardLabel)).length,
      latestReward: latest?.rewardLabel || null,
      lastPlayedAt: toIsoDate(latest?.playedAt),
    };
  });
}

app.get("/api/admin/stats", requireAdmin, handle(async (_req, res) => {
  const [students, plays] = await Promise.all([
    table("students"),
    table("gamePlays"),
  ]);
  res.json({
    playerCount: students.length,
    spinCount: plays.length,
    rewardCount: plays.filter((play) => Boolean(play.rewardLabel)).length,
  });
}));

app.get("/api/admin/players", requireAdmin, handle(async (req, res) => {
  const query = normalizeSearch(req.query.q);
  const requestedPage = Number(req.query.page || 1);
  const requestedLimit = Number(req.query.limit || 10);
  const page =
    Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const limit =
    Number.isSafeInteger(requestedLimit) && requestedLimit > 0
      ? Math.min(requestedLimit, 100)
      : 10;
  const allPlayers = await getAdminPlayers();
  const filtered = allPlayers.filter(
    (player) =>
      !query ||
      [
        player.name,
        player.phone,
        player.email,
        player.province,
        player.school,
        player.major,
      ].some((value) => normalizeSearch(value).includes(query))
  );
  filtered.sort(
    (a, b) => Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0)
  );
  res.json({
    players: filtered.slice((page - 1) * limit, page * limit),
    total: filtered.length,
    page,
    limit,
  });
}));

app.get("/api/admin/export", requireAdmin, handle(async (req, res) => {
  const startDate = reportDate(req.query.startDate);
  const endDate = reportDate(req.query.endDate);
  if (startDate === undefined || endDate === undefined) {
    return res.status(400).json({ error: "Ngày lọc báo cáo không hợp lệ." });
  }
  if (startDate && endDate && startDate > endDate) {
    return res.status(400).json({
      error: "Ngày bắt đầu không được sau ngày kết thúc.",
    });
  }
  const inside = (date, start, end) => {
    if (!date) return false;
    const day = date.slice(0, 10);
    return (!start || day >= start) && (!end || day <= end);
  };
  const [players, plays, majors, games, students] = await Promise.all([
    getAdminPlayers(),
    table("gamePlays"),
    table("majors"),
    table("games"),
    table("students"),
  ]);
  const filteredPlayers = players.filter((player) =>
    inside(player.createdAt, startDate, endDate)
  );
  const filteredStudentRows = students.filter((student) =>
    inside(student.consentedAt, startDate, endDate)
  );
  const filteredPlays = plays.filter((play) =>
    inside(play.playedAt, startDate, endDate)
  );
  const majorCounts = new Map();
  for (const student of filteredStudentRows) {
    const major = majors.find(
      (row) => asNumber(row.id) === asNumber(student.majorId)
    )?.name;
    if (major) majorCounts.set(major, (majorCounts.get(major) || 0) + 1);
  }
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "CUSC";
  workbook.created = new Date();
  workbook.subject = "Danh sách học sinh đăng ký tuyển sinh";
  const summary = workbook.addWorksheet("Tổng kết");
  summary.addRows([
    ["BÁO CÁO TUYỂN SINH"],
    ["Thời gian xuất", new Date()],
    [
      "Khoảng thời gian đăng ký",
      startDate || endDate
        ? `${startDate || "Không giới hạn"} đến ${endDate || "Không giới hạn"}`
        : "Toàn bộ thời gian",
    ],
    ["Chỉ số", "Giá trị"],
    ["Học sinh đăng ký", filteredStudentRows.length],
    ["Lượt chơi", filteredPlays.length],
    ["Lượt trúng thưởng", filteredPlays.filter((play) => play.rewardLabel).length],
    [],
    ["Ngành quan tâm", "Số học sinh"],
    ...[...majorCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "vi"))
      .map(([major, count]) => [major, count]),
  ]);
  summary.columns = [{ width: 36 }, { width: 28 }];
  summary.getCell("B2").numFmt = "dd/mm/yyyy hh:mm";
  summary.getRow(1).font = { bold: true, size: 16 };
  summary.getRow(4).font = { bold: true, color: { argb: "FF0755B8" } };
  summary.getRow(9).font = { bold: true, color: { argb: "FF0755B8" } };
  summary.views = [{ state: "frozen", ySplit: 4 }];

  const studentSheet = workbook.addWorksheet("Học sinh");
  studentSheet.columns = [
    { header: "Mã học sinh", key: "id", width: 16 },
    { header: "Họ tên", key: "name", width: 26 },
    { header: "Số điện thoại", key: "phone", width: 18 },
    { header: "Email", key: "email", width: 30 },
    { header: "Tỉnh/thành", key: "province", width: 22 },
    { header: "Trường", key: "school", width: 40 },
    { header: "Ngành quan tâm", key: "major", width: 32 },
    { header: "Trạng thái OA", key: "oaStatus", width: 22 },
    { header: "Ngày đăng ký", key: "createdAt", width: 22 },
    { header: "Kết quả vòng quay", key: "latestReward", width: 28 },
    { header: "Thời gian chơi", key: "lastPlayedAt", width: 22 },
  ];
  studentSheet.addRows(
    filteredPlayers.map((player) => ({
      ...player,
      oaStatus: player.isFollowingOa ? "Đã xác minh" : "Chưa xác minh",
      createdAt: player.createdAt ? new Date(player.createdAt) : null,
      lastPlayedAt: player.lastPlayedAt ? new Date(player.lastPlayedAt) : null,
    }))
  );
  const studentIds = new Map(
    students.map((student) => [asNumber(student.id), student])
  );
  const playSheet = workbook.addWorksheet("Lượt chơi");
  playSheet.columns = [
    { header: "Mã lượt chơi", key: "id", width: 16 },
    { header: "Mã học sinh", key: "studentId", width: 16 },
    { header: "Họ tên", key: "name", width: 26 },
    { header: "Số điện thoại", key: "phone", width: 18 },
    { header: "Ngành quan tâm", key: "major", width: 32 },
    { header: "Kết quả", key: "reward", width: 32 },
    { header: "Thời gian chơi", key: "createdAt", width: 22 },
  ];
  playSheet.addRows(
    filteredPlays.map((play) => {
      const student = studentIds.get(asNumber(play.studentId));
      const major = majors.find(
        (item) => asNumber(item.id) === asNumber(student?.majorId)
      )?.name;
      return {
        id: asNumber(play.id),
        studentId: asNumber(play.studentId),
        name: student?.name || "",
        phone: student?.phone || "",
        major: major || "",
        reward: play.rewardLabel || "Chúc bạn may mắn lần sau!",
        createdAt: play.playedAt ? new Date(play.playedAt) : null,
      };
    })
  );
  for (const sheet of [studentSheet, playSheet]) {
    sheet.views = [{ state: "frozen", ySplit: 1 }];
    sheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
    sheet.getRow(1).fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF0068FF" },
    };
  }
  studentSheet.autoFilter = { from: "A1", to: "K1" };
  playSheet.autoFilter = { from: "A1", to: "G1" };
  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  res.setHeader(
    "Content-Type",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  );
  res.setHeader(
    "Content-Disposition",
    'attachment; filename="cusc-student-report.xlsx"'
  );
  res.send(buffer);
}));

app.use((error, _req, res, _next) => {
  if (error instanceof SyntaxError && "body" in error) {
    return res.status(400).json({ error: "JSON không hợp lệ." });
  }
  if (error && error.type === "entity.too.large") {
    return res.status(413).json({ error: "Dữ liệu gửi lên quá lớn." });
  }
  if (Number.isInteger(error.status) && error.status >= 400 && error.status < 500) {
    return res.status(error.status).json({ error: error.message });
  }
  console.error("API request failed:", error);
  res.status(500).json({ error: "Lỗi máy chủ." });
});

async function start() {
  const title = await store.initialize();
  const games = await table("games");
  if (!games.length) {
    await save("games", [
      {
        id: 1,
        code: "lucky_wheel",
        name: "Vòng quay may mắn",
        description: "Quay để nhận quà",
        iconUrl: "",
        routePath: "/wheel",
        isActive: true,
        sortOrder: 0,
      },
      {
        id: 2,
        code: "puzzle",
        name: "Xếp hình",
        description: "Ghép hình trong thời gian quy định",
        iconUrl: "",
        routePath: "/puzzle",
        isActive: true,
        sortOrder: 1,
      },
    ]);
  }
  const wheelPrizes = await table("wheelPrizes");
  if (!wheelPrizes.length) {
    await save("wheelPrizes", [
      {
        id: 1,
        gameId: 1,
        label: "Chúc bạn may mắn lần sau!",
        isReward: false,
        weight: 1,
        sortOrder: 0,
        isActive: true,
      },
      {
        id: 2,
        gameId: 1,
        label: "Cảm ơn bạn đã tham gia!",
        isReward: false,
        weight: 1,
        sortOrder: 1,
        isActive: true,
      },
    ]);
  }
  const server = app.listen(port, "0.0.0.0", () => {
    console.log(`Google Sheets API server listening on port ${port} (${title}).`);
  });
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => server.close(() => process.exit(0)));
  }
}

start().catch((error) => {
  console.error("Could not initialize Google Sheets backend:", error.message);
  process.exitCode = 1;
});
