const ExcelJS = require("exceljs");
const { GoogleSheetsStore } = require("./google-sheets-store.cjs");

function normalizeText(value) {
  return String(value || "")
    .normalize("NFC")
    .replace(/\s+/gu, " ")
    .trim();
}

function normalizeSearch(value) {
  return normalizeText(value)
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/đ/giu, "d")
    .toLowerCase();
}

function cellText(cell) {
  const source = cell.master || cell;
  const value = source.text || source.value;
  if (value && typeof value === "object" && "text" in value) {
    return normalizeText(value.text);
  }
  return normalizeText(value);
}

function findHeader(worksheet) {
  for (let rowNumber = 1; rowNumber <= Math.min(worksheet.rowCount, 30); rowNumber++) {
    const row = worksheet.getRow(rowNumber);
    let schoolColumn = null;
    let provinceColumn = null;
    for (let column = 1; column <= worksheet.columnCount; column++) {
      const heading = normalizeSearch(cellText(row.getCell(column)));
      if (
        heading.startsWith("truong") ||
        heading.startsWith("ten truong") ||
        heading === "school" ||
        heading.startsWith("school ")
      ) {
        schoolColumn = column;
      }
      if (
        heading.includes("tinh") ||
        heading.includes("thanh pho") ||
        heading.includes("province")
      ) {
        provinceColumn = column;
      }
    }
    if (schoolColumn) {
      return { rowNumber, schoolColumn, provinceColumn };
    }
  }
  return null;
}

function extractCatalog(workbook) {
  const provinceNames = [];
  const schools = [];

  for (const worksheet of workbook.worksheets) {
    const header = findHeader(worksheet);
    if (!header) continue;

    let currentProvince = "";
    for (
      let rowNumber = header.rowNumber + 1;
      rowNumber <= worksheet.rowCount;
      rowNumber++
    ) {
      const row = worksheet.getRow(rowNumber);
      const schoolName = cellText(row.getCell(header.schoolColumn));
      const provinceFromRow = header.provinceColumn
        ? cellText(row.getCell(header.provinceColumn))
        : "";
      if (provinceFromRow) currentProvince = provinceFromRow;
      if (!schoolName || !currentProvince) continue;

      if (!provinceNames.includes(currentProvince)) {
        provinceNames.push(currentProvince);
      }
      schools.push({ province: currentProvince, name: schoolName });
    }
  }

  const uniqueSchools = [];
  const seenSchools = new Set();
  for (const school of schools) {
    const key = `${school.province.toLocaleLowerCase()}|${school.name.toLocaleLowerCase()}`;
    if (seenSchools.has(key)) continue;
    seenSchools.add(key);
    uniqueSchools.push(school);
  }

  if (!provinceNames.length || !uniqueSchools.length) {
    throw new Error(
      "No province/school rows were recognized. Expected column headings containing 'Tỉnh/Thành phố' and 'Trường'."
    );
  }

  return { provinceNames, schools: uniqueSchools };
}

async function main() {
  const workbookPath = process.argv[2];
  if (!workbookPath) {
    throw new Error(
      "Usage: npm run import:school-catalog -- <path-to-xlsx> [--replace-existing]"
    );
  }
  const replaceExisting = process.argv.includes("--replace-existing");

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(workbookPath);
  const { provinceNames, schools } = extractCatalog(workbook);

  const store = new GoogleSheetsStore();
  await store.initialize();
  const [existingProvinces, existingSchools] = await Promise.all([
    store.readTable("provinces"),
    store.readTable("schools"),
  ]);
  if (
    (existingProvinces.length || existingSchools.length) &&
    !replaceExisting
  ) {
    throw new Error(
      "The provinces or schools tab already contains data; pass --replace-existing to replace both tabs."
    );
  }

  const provinceIds = new Map(
    provinceNames.map((name, index) => [name, index + 1])
  );
  const provinceRows = provinceNames.map((name, index) => ({
    id: index + 1,
    name,
    isActive: true,
    sortOrder: index,
  }));
  const schoolRows = schools.map((school, index) => ({
    id: index + 1,
    provinceId: provinceIds.get(school.province),
    name: school.name,
    displayName: school.name,
    searchText: normalizeSearch(school.name),
    isActive: true,
    sortOrder: index,
  }));

  await store.writeRows("provinces", provinceRows);
  await store.writeRows("schools", schoolRows);
  console.log(
    `Imported ${provinceRows.length} provinces and ${schoolRows.length} schools.`
  );
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`School catalog import failed: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { extractCatalog };
