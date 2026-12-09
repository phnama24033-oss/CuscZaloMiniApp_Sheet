const crypto = require("node:crypto");
const fs = require("node:fs/promises");

const TABLES = {
  students: [
    "id",
    "zaloUserId",
    "name",
    "phone",
    "email",
    "provinceId",
    "schoolId",
    "schoolOther",
    "majorId",
    "consentedAt",
    "isFollowingOa",
  ],
  provinces: ["id", "name", "isActive", "sortOrder"],
  schools: [
    "id",
    "provinceId",
    "name",
    "displayName",
    "searchText",
    "isActive",
  ],
  majors: ["id", "name", "isActive", "sortOrder"],
  news: [
    "id",
    "title",
    "summary",
    "content",
    "imageUrl",
    "publishedAt",
    "isPublished",
    "sortOrder",
  ],
  games: [
    "id",
    "code",
    "name",
    "description",
    "iconUrl",
    "routePath",
    "isActive",
    "sortOrder",
  ],
  wheelPrizes: [
    "id",
    "gameId",
    "label",
    "isReward",
    "weight",
    "sortOrder",
    "isActive",
    "quantity",
  ],
  gamePlays: [
    "id",
    "studentId",
    "gameId",
    "wheelPrizeId",
    "resultLabel",
    "rewardLabel",
    "playedAt",
  ],
  appSettings: ["settingKey", "settingValue"],
  puzzlePlays: [
    "id",
    "studentId",
    "level",
    "status",
    "startedAt",
    "completedAt",
  ],
  puzzleImages: [
    "id",
    "name",
    "mimeType",
    "driveFileId",
    "isActive",
    "sortOrder",
  ],
};

function toBase64Url(value) {
  return Buffer.from(value).toString("base64url");
}

function quoteSheetName(name) {
  return `'${name.replace(/'/g, "''")}'`;
}

function columnName(index) {
  let name = "";
  let value = index + 1;
  while (value > 0) {
    const remainder = (value - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    value = Math.floor((value - 1) / 26);
  }
  return name;
}

class GoogleSheetsStore {
  constructor() {
    this.spreadsheetId = process.env.GOOGLE_SPREADSHEET_ID?.trim();
    this.driveFolderId = process.env.GOOGLE_DRIVE_FOLDER_ID?.trim();
    this.credentialsPath = process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
    this.credentials = null;
    this.accessToken = null;
    this.accessTokenExpiresAt = 0;
    this.sheetIds = new Map();
  }

  async initialize() {
    if (!this.spreadsheetId || !this.credentialsPath) {
      throw new Error(
        "GOOGLE_SPREADSHEET_ID and GOOGLE_APPLICATION_CREDENTIALS must be configured."
      );
    }

    this.credentials = JSON.parse(
      await fs.readFile(this.credentialsPath, "utf8")
    );
    if (
      typeof this.credentials.client_email !== "string" ||
      typeof this.credentials.private_key !== "string"
    ) {
      throw new Error("The Google service-account key is invalid.");
    }

    let response = await this.request(
      `/spreadsheets/${encodeURIComponent(this.spreadsheetId)}?fields=properties.title,sheets.properties`
    );
    let existingSheets = new Map(
      (response.sheets || []).map((sheet) => [
        sheet.properties.title,
        sheet.properties.sheetId,
      ])
    );
    const missingTables = Object.keys(TABLES).filter(
      (table) => !existingSheets.has(table)
    );

    if (missingTables.length) {
      await this.request(
        `/spreadsheets/${encodeURIComponent(this.spreadsheetId)}:batchUpdate`,
        {
          method: "POST",
          body: JSON.stringify({
            requests: missingTables.map((title) => ({
              addSheet: { properties: { title } },
            })),
          }),
        }
      );
      response = await this.request(
        `/spreadsheets/${encodeURIComponent(this.spreadsheetId)}?fields=properties.title,sheets.properties`
      );
      existingSheets = new Map(
        (response.sheets || []).map((sheet) => [
          sheet.properties.title,
          sheet.properties.sheetId,
        ])
      );
    }
    this.sheetIds = existingSheets;

    for (const [table, headers] of Object.entries(TABLES)) {
      const current = await this.getValues(
        `${quoteSheetName(table)}!A1:${columnName(headers.length - 1)}1`
      );
      if (!current.length || current[0].every((cell) => cell === "")) {
        await this.updateValues(`${quoteSheetName(table)}!A1`, [headers]);
      } else if (
        table === "wheelPrizes" &&
        headers.slice(0, -1).length === current[0].length &&
        headers
          .slice(0, -1)
          .every((header, index) => current[0][index] === header)
      ) {
        await this.updateValues(
          `${quoteSheetName(table)}!A1:${columnName(headers.length - 1)}1`,
          [headers]
        );
      } else if (
        headers.length !== current[0].length ||
        headers.some((header, index) => current[0][index] !== header)
      ) {
        throw new Error(
          `The "${table}" tab has unexpected headers; it was not modified.`
        );
      }
    }

    return response.properties.title;
  }

  async getAccessToken() {
    if (this.accessToken && Date.now() < this.accessTokenExpiresAt - 60_000) {
      return this.accessToken;
    }

    const issuedAt = Math.floor(Date.now() / 1000);
    const header = toBase64Url(
      JSON.stringify({ alg: "RS256", typ: "JWT" })
    );
    const claims = toBase64Url(
      JSON.stringify({
        iss: this.credentials.client_email,
        scope:
          "https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive",
        aud: "https://oauth2.googleapis.com/token",
        iat: issuedAt,
        exp: issuedAt + 3600,
      })
    );
    const unsignedToken = `${header}.${claims}`;
    const signature = crypto
      .sign("RSA-SHA256", Buffer.from(unsignedToken), this.credentials.private_key)
      .toString("base64url");
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: `${unsignedToken}.${signature}`,
      }),
    });
    const result = await response.json();
    if (!response.ok || typeof result.access_token !== "string") {
      throw new Error("Google authentication failed.");
    }

    this.accessToken = result.access_token;
    this.accessTokenExpiresAt = Date.now() + Number(result.expires_in) * 1000;
    return this.accessToken;
  }

  async request(path, options = {}) {
    const token = await this.getAccessToken();
    const response = await fetch(`https://sheets.googleapis.com/v4${path}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        ...options.headers,
      },
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) {
      const message =
        typeof body?.error?.message === "string"
          ? body.error.message
          : `Google Sheets request failed (${response.status}).`;
      throw new Error(message);
    }
    return body;
  }

  async getValues(range) {
    const result = await this.request(
      `/spreadsheets/${encodeURIComponent(this.spreadsheetId)}/values/${encodeURIComponent(range)}`
    );
    return result.values || [];
  }

  async updateValues(range, values) {
    return this.request(
      `/spreadsheets/${encodeURIComponent(this.spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=RAW`,
      {
        method: "PUT",
        body: JSON.stringify({ values }),
      }
    );
  }

  async readTable(table) {
    const headers = TABLES[table];
    if (!headers) throw new Error(`Unknown Google Sheets table: ${table}`);
    const values = await this.getValues(
      `${quoteSheetName(table)}!A1:${columnName(headers.length - 1)}`
    );
    return values.slice(1).map((cells, index) => ({
      _rowNumber: index + 2,
      ...Object.fromEntries(
        headers.map((header, columnIndex) => [
          header,
          cells[columnIndex] ?? "",
        ])
      ),
    }));
  }

  async appendRows(table, rows) {
    const headers = TABLES[table];
    if (!headers) throw new Error(`Unknown Google Sheets table: ${table}`);
    if (!rows.length) return;
    const values = rows.map((row) =>
      headers.map((header) => row[header] ?? "")
    );
    return this.request(
      `/spreadsheets/${encodeURIComponent(this.spreadsheetId)}/values/${encodeURIComponent(`${quoteSheetName(table)}!A:${columnName(headers.length - 1)}`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
      {
        method: "POST",
        body: JSON.stringify({ values }),
      }
    );
  }

  async writeRows(table, rows) {
    return this.writeTables({ [table]: rows });
  }

  async writeTables(tables) {
    const requests = [];
    for (const [table, rows] of Object.entries(tables)) {
      const headers = TABLES[table];
      if (!headers) throw new Error(`Unknown Google Sheets table: ${table}`);
      const sheetId = this.sheetIds.get(table);
      if (!Number.isInteger(sheetId)) {
        throw new Error(`The "${table}" tab is not initialized.`);
      }
      const quotedName = quoteSheetName(table);
      const existing = await this.getValues(
        `${quotedName}!A:${columnName(headers.length - 1)}`
      );
      const values = [
        headers,
        ...rows.map((row) => headers.map((header) => row[header] ?? "")),
      ];
      const rowCount = Math.max(existing.length, values.length);
      const rowData = Array.from({ length: rowCount }, (_, rowIndex) => ({
        values: Array.from({ length: headers.length }, (_, columnIndex) => {
          const value = values[rowIndex]?.[columnIndex];
          if (typeof value === "boolean") {
            return { userEnteredValue: { boolValue: value } };
          }
          if (typeof value === "number" && Number.isFinite(value)) {
            return { userEnteredValue: { numberValue: value } };
          }
          return value === undefined || value === null || value === ""
            ? {}
            : { userEnteredValue: { stringValue: String(value) } };
        }),
      }));
      requests.push({
        updateCells: {
          range: {
            sheetId,
            startRowIndex: 0,
            endRowIndex: rowCount,
            startColumnIndex: 0,
            endColumnIndex: headers.length,
          },
          rows: rowData,
          fields: "userEnteredValue",
        },
      });
    }
    return this.request(
      `/spreadsheets/${encodeURIComponent(this.spreadsheetId)}:batchUpdate`,
      {
        method: "POST",
        body: JSON.stringify({ requests }),
      }
    );
  }

  async uploadImage(name, mimeType, buffer) {
    if (!this.driveFolderId) {
      throw new Error("GOOGLE_DRIVE_FOLDER_ID must be configured.");
    }
    const token = await this.getAccessToken();
    const boundary = `cusc_${crypto.randomUUID()}`;
    const metadata = JSON.stringify({
      name,
      mimeType,
      parents: [this.driveFolderId],
    });
    const body = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`
      ),
      buffer,
      Buffer.from(`\r\n--${boundary}--`),
    ]);
    const response = await fetch(
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": `multipart/related; boundary=${boundary}`,
        },
        body,
      }
    );
    const result = await response.json().catch(() => null);
    if (!response.ok || typeof result?.id !== "string") {
      const message =
        typeof result?.error?.message === "string"
          ? result.error.message.slice(0, 300)
          : "Google Drive did not return a file ID.";
      throw new Error(
        `Google Drive upload failed (${response.status}): ${message}`
      );
    }
    return result.id;
  }

  async readImage(fileId) {
    const token = await this.getAccessToken();
    const response = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!response.ok) {
      throw new Error(`Could not read the Google Drive image (${response.status}).`);
    }
    return Buffer.from(await response.arrayBuffer());
  }

  async listFolderImages() {
    if (!this.driveFolderId) {
      throw new Error("GOOGLE_DRIVE_FOLDER_ID must be configured.");
    }
    const token = await this.getAccessToken();
    const files = [];
    let pageToken;
    do {
      const params = new URLSearchParams({
        q: `'${this.driveFolderId.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}' in parents and trashed = false and mimeType contains 'image/'`,
        pageSize: "1000",
        orderBy: "name",
        fields: "nextPageToken,files(id,name,mimeType,size)",
        supportsAllDrives: "true",
        includeItemsFromAllDrives: "true",
      });
      if (pageToken) params.set("pageToken", pageToken);
      const response = await fetch(
        `https://www.googleapis.com/drive/v3/files?${params}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      const result = await response.json().catch(() => null);
      if (!response.ok || !Array.isArray(result?.files)) {
        const message =
          typeof result?.error?.message === "string"
            ? result.error.message.slice(0, 300)
            : "Google Drive did not return an image list.";
        throw new Error(
          `Google Drive listing failed (${response.status}): ${message}`
        );
      }
      files.push(...result.files);
      pageToken = result.nextPageToken;
    } while (pageToken);

    return files
      .filter(
        (file) =>
          typeof file.id === "string" &&
          typeof file.name === "string" &&
          ["image/png", "image/jpeg", "image/webp"].includes(file.mimeType)
      )
      .map((file) => ({
        id: file.id,
        name: file.name,
        mimeType: file.mimeType,
        sizeBytes: Number(file.size) || 0,
      }));
  }

  async findImagesByName(name) {
    const token = await this.getAccessToken();
    const escapedName = name.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
    const files = [];
    let pageToken;
    do {
      const params = new URLSearchParams({
        q: `name = '${escapedName}' and trashed = false and mimeType contains 'image/'`,
        pageSize: "2",
        fields: "nextPageToken,incompleteSearch,files(id,name,mimeType,size)",
        supportsAllDrives: "true",
        includeItemsFromAllDrives: "true",
        corpora: "allDrives",
      });
      if (pageToken) params.set("pageToken", pageToken);
      const response = await fetch(
        `https://www.googleapis.com/drive/v3/files?${params}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      const result = await response.json().catch(() => null);
      if (!response.ok || !Array.isArray(result?.files)) {
        const message =
          typeof result?.error?.message === "string"
            ? result.error.message.slice(0, 300)
            : "Google Drive did not return a file search result.";
        throw new Error(
          `Google Drive image search failed (${response.status}): ${message}`
        );
      }
      if (result.incompleteSearch) {
        throw new Error("Google Drive image search was incomplete.");
      }
      files.push(
        ...result.files.filter(
          (file) =>
            typeof file.id === "string" &&
            file.name === name &&
            [
              "image/jpeg",
              "image/png",
              "image/webp",
              "image/gif",
              "image/avif",
            ].includes(file.mimeType)
        )
      );
      pageToken = files.length < 2 ? result.nextPageToken : null;
    } while (pageToken);

    return files;
  }
}

module.exports = { GoogleSheetsStore, TABLES };
