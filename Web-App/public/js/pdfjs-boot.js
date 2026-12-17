// PDF.js as window.pdfjsLib, in its own file because the CSP blocks inline module scripts.
import * as pdfjsLib from '/vendor/pdfjs/pdf.min.mjs?v=6.5.438';

pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs?v=6.5.438';
window.pdfjsLib = pdfjsLib;
