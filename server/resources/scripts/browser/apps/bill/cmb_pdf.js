import { parseCmbStatement } from '../../../common/apps/bill/cmb_statement.js';
import { getDocument, GlobalWorkerOptions } from '../../../vendor/pdfjs/pdf.js';

// 本地分发 pdfjs-dist 5.4.624 的通用构建和同版本 worker，文件扩展名适配静态服务。
GlobalWorkerOptions.workerSrc = new URL('../../../vendor/pdfjs/pdf_worker.js', import.meta.url).href;

/** 仅读取本机 PDF 文字层，不渲染页面、不加载外部字体或执行文档脚本。 */
export async function parseCmbPdf(buffer) {
  const task = getDocument({
    data: new Uint8Array(buffer),
    isEvalSupported: false,
    useWorkerFetch: false,
    disableFontFace: true,
    useWasm: false,
    verbosity: 0,
  });
  try {
    const pdf = await task.promise;
    const pages = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const { items } = await page.getTextContent();
      pages.push(items);
      page.cleanup();
    }
    return parseCmbStatement(pages);
  } catch (error) {
    if (error.name === 'PasswordException') throw new Error('请先解除 PDF 的打开密码，再导入流水。');
    if (error.name === 'InvalidPDFException') throw new Error('文件不是有效的 PDF。');
    throw error;
  } finally {
    await task.destroy();
  }
}
