// An Excel file to rows of text. SheetJS is vendored and loaded on first use.
// Anything that goes wrong (the reader didn't load, or it can't read the file) is one plain message.
const CANT = "Couldn't open that spreadsheet here. Save it as .csv and try again.";
let loading = null;

function loadXlsx() {
  if (globalThis.XLSX?.read) return Promise.resolve(globalThis.XLSX);
  loading ??= new Promise((resolve, reject) => {
    const fail = () => { loading = null; el.remove(); reject(new Error(CANT)); };
    const el = document.createElement('script');
    el.src = new URL('../../vendor/xlsx.mini.min.js', import.meta.url).href;
    el.onload = () => (globalThis.XLSX?.read ? resolve(globalThis.XLSX) : fail());
    el.onerror = fail;
    document.head.append(el);
  });
  return loading;
}

// input: a File or Blob, or an ArrayBuffer or byte array. xlsx: an already loaded reader (tests pass one).
export async function readSheet(input, xlsx) {
  const X = xlsx || await loadXlsx();
  const data = typeof input.arrayBuffer === 'function' ? await input.arrayBuffer() : input;
  try {
    const book = X.read(data, { type: 'array', cellDates: false });
    const sheet = book.Sheets[book.SheetNames[0]];
    const rows = X.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: '', blankrows: true });
    return rows.map(r => r.map(c => String(c ?? '')));
  } catch {
    throw new Error(CANT);
  }
}
