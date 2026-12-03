// পর্দার ফর্ম (প্রিন্টের মতো) হুবহু ছবি করে A4 আড়াআড়ি PDF বানানো।
// লেখা ১১px; এক পক্ষ এক পাতায় না আঁটলে সারির মাঝখানে না কেটে পরের পাতায় যায়,
// আর পরের পাতার শুরুতে টেবিলের মাথা (বার ও তারিখ, সময়…) আবার বসে।
//
// টেবিলের দাগ: html2canvas পাশাপাশি দুই ঘরের দাগ আলাদা করে আঁকে, ফলে দাগ মোটা ও
// অসমান হয়। তাই ছবি তোলার সময় দাগ লুকানো থাকে (.pdfcap), আর এখানে প্রতিটি ঘরের
// কিনারা মেপে পুরো পিক্সেলে বসানো একই মাপের সরু দাগ (প্রায় ০.৫ পয়েন্ট) আঁকা হয়।
import { nikoshReady } from './fonts'

const PAGE_W = 297
const PAGE_H = 210
const MARGIN = 8
const SCALE = 3
const LINE = 2 // ছবির পিক্সেলে দাগের পুরুত্ব (২৮১ মিমি চওড়ায় ≈ ০.১৮ মিমি ≈ ০.৫ পয়েন্ট)

// দাগের এক পাশ থেকে আরেক পাশ: কিনারা c হলে দাগ থাকে [c-1, c+1)
const lo = (c: number) => c - LINE / 2

function drawGrid(canvas: HTMLCanvasElement, sheet: HTMLElement, k: number) {
  const ctx = canvas.getContext('2d')!
  ctx.setTransform(1, 0, 0, 1, 0, 0) // html2canvas নিজের ৩ গুণ মাপ রেখে যায়; দাগ আঁকা হয় ছবির পিক্সেলে
  const base = sheet.getBoundingClientRect()
  const W = canvas.width
  const H = canvas.height
  const sx = (v: number) => Math.round((v - base.left) * k)
  const sy = (v: number) => Math.round((v - base.top) * k)
  const clampX = (x: number) => Math.min(Math.max(x, 0), W - LINE)
  const clampY = (y: number) => Math.min(Math.max(y, 0), H - LINE)
  ctx.fillStyle = '#000'
  for (const cell of Array.from(sheet.querySelectorAll('td, th'))) {
    const r = cell.getBoundingClientRect()
    const x1 = sx(r.left), x2 = sx(r.right), y1 = sy(r.top), y2 = sy(r.bottom)
    const w = x2 - x1 + LINE
    const h = y2 - y1 + LINE
    ctx.fillRect(clampX(lo(x1)), clampY(lo(y1)), w, LINE) // উপরে
    ctx.fillRect(clampX(lo(x1)), clampY(lo(y2)), w, LINE) // নিচে
    ctx.fillRect(clampX(lo(x1)), clampY(lo(y1)), LINE, h) // বামে
    ctx.fillRect(clampX(lo(x2)), clampY(lo(y1)), LINE, h) // ডানে
  }
}

export async function sheetsToPdf(sheets: HTMLElement[]): Promise<Blob> {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')])
  await nikoshReady()
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true })
  const maxW = PAGE_W - MARGIN * 2
  const maxH = PAGE_H - MARGIN * 2
  let first = true

  for (const sheet of sheets) {
    const canvas = await html2canvas(sheet, {
      scale: SCALE, backgroundColor: '#ffffff', logging: false,
      onclone: (_doc, el) => el.classList.add('pdfcap'), // শুধু কপিতে; পর্দার ফর্ম যেমন আছে তেমন থাকে
    })
    const k = canvas.width / sheet.getBoundingClientRect().width // CSS পিক্সেল → ছবির পিক্সেল
    drawGrid(canvas, sheet, k)
    const top = sheet.getBoundingClientRect().top
    const edge = (v: number) => Math.round((v - top) * k)

    // যেখানে কাটা যায়: প্রতিটি সারির নিচের দাগের ঠিক পরে (দাগ আগের পাতায় পুরোটা থাকে), আর একদম শেষে
    const thead = sheet.querySelector('thead')
    const headTop = thead ? Math.max(0, lo(edge(thead.getBoundingClientRect().top))) : 0
    const headBottom = thead ? lo(edge(thead.getBoundingClientRect().bottom)) + LINE : 0
    const cuts = Array.from(sheet.querySelectorAll('tbody > tr')).map((tr) => Math.min(canvas.height, lo(edge(tr.getBoundingClientRect().bottom)) + LINE))
    cuts.push(canvas.height)

    const pagePx = Math.floor((maxH / maxW) * canvas.width) // এক পাতায় কত উঁচু ছবি ধরে
    let start = 0
    let page = 0
    while (start < canvas.height - 1) {
      const head = page > 0 && thead ? headBottom - headTop : 0
      const room = pagePx - head
      let end = cuts.filter((c) => c > start && c - start <= room).pop()
      if (end === undefined) end = Math.min(start + room, canvas.height) // একটি সারিই পাতার চেয়ে বড় হলে
      const part = document.createElement('canvas')
      part.width = canvas.width
      part.height = head + (end - start)
      const ctx = part.getContext('2d')!
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, part.width, part.height)
      if (head) ctx.drawImage(canvas, 0, headTop, canvas.width, head, 0, 0, canvas.width, head)
      ctx.drawImage(canvas, 0, start, canvas.width, end - start, 0, head, canvas.width, end - start)

      const w = maxW
      const h = (part.height / part.width) * w
      if (!first) pdf.addPage('a4', 'landscape')
      first = false
      pdf.addImage(part.toDataURL('image/png'), 'PNG', MARGIN, MARGIN, w, h, undefined, 'FAST')
      start = end
      page++
    }
  }
  return pdf.output('blob')
}
