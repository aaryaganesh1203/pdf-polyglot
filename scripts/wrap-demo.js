// Draws wrapped paragraphs in five languages: node scripts/wrap-demo.js <file.pdf>
import { writeFileSync } from 'node:fs';
import { PDFDocument, rgb } from 'pdf-lib';
import { embedPolyglotFont } from '../src/index.js';
import { read, samples } from '../test/samples.js';

const paragraphs = {
  Arabic: 'يولد جميع الناس أحرارا متساوين في الكرامة والحقوق (المادة 1). وقد وهبوا عقلا وضميرا وعليهم أن يعامل بعضهم بعضا بروح الإخاء.',
  Hebrew: 'כל בני האדם נולדו בני חורין ושווים בערכם ובזכויותיהם (סעיף 1). כולם חוננו בתבונה ובמצפון, Invoice 2026, לפיכך חובה עליהם לנהוג איש ברעהו ברוח של אחווה.',
  Hindi: 'सभी मनुष्यों को गौरव और अधिकारों के मामले में जन्मजात स्वतन्त्रता और समानता प्राप्त है। उन्हें बुद्धि और अन्तरात्मा की देन प्राप्त है।',
  Tamil: 'மனிதப் பிறிவியினர் சகலரும் சுதந்திரமாகவே பிறக்கின்றனர்; அவர்கள் மதிப்பிலும் உரிமைகளிலும் சமமானவர்கள்.',
  Thai: 'มนุษย์ทั้งหลายเกิดมามีอิสระและเสมอภาคกันในเกียรติศักดิ์และสิทธิ ต่างมีเหตุผลและมโนธรรม และควรปฏิบัติต่อกันด้วยเจตนารมณ์แห่งภราดรภาพ',
};
const doc = await PDFDocument.create();
const page = doc.addPage([640, 420]);
Object.entries(paragraphs).forEach(([name, text], i) => {
  const font = embedPolyglotFont(doc, read(samples.find((s) => s.name === name)));
  const x = 20 + (i % 3) * 205;
  const top = 400 - Math.floor(i / 3) * 200;
  page.drawRectangle({ x, y: top - 185, width: 190, height: 185, borderWidth: 0.5, borderColor: rgb(0.6, 0.6, 0.6) });
  font.drawText(page, text, { x: x + 5, y: top - 20, size: 14, maxWidth: 180 });
});
const thai = embedPolyglotFont(doc, read(samples.find((s) => s.name === 'Thai')));
['left', 'center', 'right'].forEach((align, i) => {
  thai.drawText(page, `Aligned ${align}\nใบแจ้งหนี้`, { x: 435, y: 180 - i * 55, size: 14, maxWidth: 180, align });
});
writeFileSync(process.argv[2] ?? 'wrap-demo.pdf', await doc.save());
