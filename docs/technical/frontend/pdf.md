---
covers: [src/renderer/src/pdf/*]
---

# PDFs

Built on pdf.js, and runs in the window.

- `extractPdf` returns the passages, the first pages' text, the title stored in the PDF, the page count and whether there is enough text to search.
- `splitPassages` cuts the text into passages of about 75 words that each stay on one page, and leaves out the reference list.
- `PdfViewer` shows the PDF and can highlight a passage. `locate` finds the passage on the page, ignoring hyphens and spaces.

Passages are saved with each paper. [Search](../backend/search.md) uses them to find sources, and opening a source marks its quote on the page.

Known limits: footnotes and figure labels stay in the passage text, and PDFs that rely on external character maps (some Chinese, Japanese and Korean ones) have not been tested.
