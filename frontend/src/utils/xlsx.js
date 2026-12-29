// Ghi file .xlsx tối giản, không dùng thư viện: .xlsx là file zip chứa XML.
// Không xuất CSV vì Excel tách cột theo dấu phân cách của từng máy, và dễ hỏng dấu tiếng Việt.

const encoder = new TextEncoder();

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc32 = (bytes) => {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
// Số nguyên little-endian: le([giá trị, số byte], ...)
const le = (...parts) => Uint8Array.from(parts.flatMap(([v, size]) => Array.from({ length: size }, (_, i) => (v >>> (8 * i)) & 0xff)));

const DOS_DATE = 0x21; // 01/01/1980, zip bắt buộc có ngày
const UTF8_NAMES = 0x800;

// Zip không nén: báo cáo chỉ vài chục KB
function zip(files) {
  const body = [];
  const directory = [];
  let offset = 0;
  for (const [path, text] of files) {
    const name = encoder.encode(path);
    const data = encoder.encode(text);
    const meta = [[20, 2], [UTF8_NAMES, 2], [0, 2], [0, 2], [DOS_DATE, 2], [crc32(data), 4], [data.length, 4], [data.length, 4], [name.length, 2], [0, 2]];
    const header = le([0x04034b50, 4], ...meta);
    body.push(header, name, data);
    directory.push(le([0x02014b50, 4], [20, 2], ...meta, [0, 2], [0, 2], [0, 2], [0, 4], [offset, 4]), name);
    offset += header.length + name.length + data.length;
  }
  const directorySize = directory.reduce((sum, part) => sum + part.length, 0);
  const end = le([0x06054b50, 4], [0, 2], [0, 2], [files.length, 2], [files.length, 2], [directorySize, 4], [offset, 4], [0, 2]);
  return new Blob([...body, ...directory, end], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const MAIN_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE_REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const escapeXml = (text) =>
  String(text).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Thứ tự khớp cellXfs trong STYLES
const NORMAL = 0;
const BOLD = 1;
const NUMBER = 2;
const NUMBER_BOLD = 3;
const STYLES = `${XML}<styleSheet xmlns="${MAIN_NS}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf/><xf fontId="1" applyFont="1"/><xf numFmtId="3" applyNumberFormat="1"/><xf numFmtId="3" fontId="1" applyNumberFormat="1" applyFont="1"/></cellXfs></styleSheet>`;

function cellXml(value, bold) {
  if (value == null) return '<c/>';
  // Chữ ghi kiểu inlineStr nên tên trạm bắt đầu bằng "=" không bị Excel chạy thành công thức
  if (typeof value !== 'number') return `<c s="${bold ? BOLD : NORMAL}" t="inlineStr"><is><t>${escapeXml(value)}</t></is></c>`;
  const style = Number.isInteger(value) ? (bold ? NUMBER_BOLD : NUMBER) : bold ? BOLD : NORMAL;
  return `<c s="${style}"><v>${value}</v></c>`;
}

// sheets: [{ name, widths: [số ký tự], rows: [{ cells: [chữ | số | null], bold? }] }]
export function buildXlsx(sheets) {
  const sheetXml = ({ widths, rows }) =>
    `${XML}<worksheet xmlns="${MAIN_NS}"><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${rows
      .map((r) => `<row>${r.cells.map((c) => cellXml(c, r.bold)).join('')}</row>`)
      .join('')}</sheetData></worksheet>`;
  const type = (part, kind) => `<Override PartName="${part}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${kind}+xml"/>`;
  return zip([
    ['[Content_Types].xml', `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${type('/xl/workbook.xml', 'sheet.main')}${type('/xl/styles.xml', 'styles')}${sheets.map((_, i) => type(`/xl/worksheets/sheet${i + 1}.xml`, 'worksheet')).join('')}</Types>`],
    ['_rels/.rels', `${XML}<Relationships xmlns="${PACKAGE_REL_NS}"><Relationship Id="rId1" Type="${REL_NS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${XML}<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><sheets>${sheets.map((s, i) => `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${XML}<Relationships xmlns="${PACKAGE_REL_NS}">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL_NS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${REL_NS}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', STYLES],
    ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)]),
  ]);
}

export function downloadFile(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  // Safari đọc blob sau cú click, thu hồi ngay thì file tải về rỗng
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
