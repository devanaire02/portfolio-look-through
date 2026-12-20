// An Excel file to rows of text. SheetJS is vendored and loaded on first use.
let loading = null;

function loadXlsx() {
  if (globalThis.XLSX) return Promise.resolve(globalThis.XLSX);
  loading ??= new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = new URL('../../vendor/xlsx.mini.min.js', import.meta.url).href;
    el.onload = () => resolve(globalThis.XLSX);
    el.onerror = () => { loading = null; reject(new Error('The Excel reader did not load.')); };
    document.head.append(el);
  });
  return loading;
}

// input: a File or Blob, or an ArrayBuffer or byte array. xlsx: an already loaded reader (tests pass one).
export async function readSheet(input, xlsx) {
  const X = xlsx || await loadXlsx();
  const data = typeof input.arrayBuffer === 'function' ? await input.arrayBuffer() : input;
  const book = X.read(data, { type: 'array', cellDates: false });
  const sheet = book.Sheets[book.SheetNames[0]];
  const rows = X.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: '', blankrows: true });
  return rows.map(r => r.map(c => String(c ?? '')));
}
