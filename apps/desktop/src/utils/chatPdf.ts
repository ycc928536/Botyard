import type { ChatMessages } from "./chatExport";

// Render with the system's CJK and emoji fonts, one A4 page at a time.
export async function chatPdf(messages: ChatMessages) {
  const canvas = document.createElement("canvas");
  canvas.width = 1190;
  canvas.height = 1684;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建 PDF 画布");
  ctx.scale(2, 2);
  const pages: string[] = [];
  let y = 0;
  function startPage() {
    ctx!.fillStyle = "white";
    ctx!.fillRect(0, 0, 595, 842);
    y = 54;
  }
  // Drawing and encoding a page takes tens of milliseconds, so hand the thread back after each one.
  async function finishPage() {
    pages.push(atob(canvas.toDataURL("image/jpeg", 0.93).split(",")[1]));
    await new Promise(resolve => setTimeout(resolve));
  }
  startPage();
  for (const message of messages) {
    for (const [index, value] of [message.author, message.text].entries()) {
      ctx.font = index ? "12px system-ui" : "bold 14px system-ui";
      const draw = async (line: string) => {
        if (y > (index ? 792 : 770)) {
          await finishPage();
          startPage();
        }
        ctx.fillStyle = index ? "#222" : "#365679";
        ctx.fillText(line, 44, y, 507);
        y += 20;
      };
      for (const paragraph of value.split(/\r\n?|\n/)) {
        let line = "";
        let width = 0;
        for (const char of paragraph) {
          const size = ctx.measureText(char).width;
          if (width + size > 507) {
            await draw(line);
            line = "";
            width = 0;
          }
          line += char;
          width += size;
        }
        await draw(line);
      }
    }
    y += 14;
  }
  await finishPage();
  return pdfFromPages(pages);
}

// All streams are binary strings so character indices equal PDF byte offsets.
export function pdfFromPages(pages: string[]) {
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  function object(content: string) {
    offsets.push(body.length);
    body += `${offsets.length} 0 obj\n${content}\nendobj\n`;
  }
  object("<< /Type /Catalog /Pages 2 0 R >>");
  object(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => (3 + i * 3) + " 0 R").join(" ")}] >>`);
  pages.forEach((jpeg, i) => {
    const id = 3 + 3 * i;
    object(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Img ${id + 1} 0 R >> >> /Contents ${id + 2} 0 R >>`);
    object(`<< /Type /XObject /Subtype /Image /Width 1190 /Height 1684 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n${jpeg}\nendstream`);
    const commands = "q 595 0 0 842 0 0 cm /Img Do Q";
    object(`<< /Length ${commands.length} >>\nstream\n${commands}\nendstream`);
  });
  const start = body.length;
  body += `xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += String(offset).padStart(10, "0") + " 00000 n \n";
  body += `trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Uint8Array.from(body, char => char.charCodeAt(0));
}
