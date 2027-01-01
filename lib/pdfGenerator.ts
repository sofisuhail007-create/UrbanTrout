"use client";

/**
 * Client-side 1-click A4 PDF generator using html-to-image + jsPDF.
 * Uses native browser SVG foreignObject rendering, locks layout to true A4 width (794px)
 * via `.ut-pdf-capture` so multi-column grids never collapse into narrow strips,
 * and guarantees crisp single-page A4 Portrait output without manual zooming.
 */
export async function downloadElementAsSinglePagePdf(
  elementId: string,
  filename: string = "UrbanTrout-Invoice.pdf",
  options?: {
    quality?: number;
    pixelRatio?: number;
    marginMm?: number;
    targetWidthPx?: number;
  }
): Promise<boolean> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return false;
  }

  const element = document.getElementById(elementId);
  if (!element) {
    console.error(`[pdfGenerator] Element with id "${elementId}" not found.`);
    return false;
  }

  const targetWidth = options?.targetWidthPx ?? 794; // 210mm at 96 DPI
  const hadCaptureClass = element.classList.contains("ut-pdf-capture");

  try {
    // Ensure all <img> elements inside are fully loaded before capturing
    const images = Array.from(element.querySelectorAll("img"));
    await Promise.all(
      images.map((img) => {
        if (img.complete && img.naturalHeight > 0) return Promise.resolve();
        return new Promise<void>((resolve) => {
          img.onload = () => resolve();
          img.onerror = () => resolve();
        });
      })
    );

    // Apply deterministic A4 capture styling so sm:/flex-col never collapse into narrow strips
    if (!hadCaptureClass) {
      element.classList.add("ut-pdf-capture");
    }

    // Flush layout & styles over two animation frames before measuring
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    );

    const captureHeight = Math.max(element.scrollHeight, element.offsetHeight);

    const { toJpeg } = await import("html-to-image");
    const { jsPDF } = await import("jspdf");

    const pixelRatio = options?.pixelRatio ?? 2.4;

    const imgData = await toJpeg(element, {
      quality: options?.quality ?? 0.95,
      pixelRatio,
      width: targetWidth,
      height: captureHeight,
      backgroundColor: "#ffffff",
      cacheBust: true,
      style: {
        width: `${targetWidth}px`,
        maxWidth: `${targetWidth}px`,
        minWidth: `${targetWidth}px`,
        margin: "0",
      },
      filter: (node) => {
        if (
          node instanceof HTMLElement &&
          (node.classList.contains("print:hidden") ||
            node.classList.contains("pdf-exclude") ||
            node.classList.contains("pdf-hide"))
        ) {
          return false;
        }
        return true;
      },
    });

    // Load image to determine exact rendered aspect ratio
    const img = new Image();
    img.src = imgData;
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = (e) => reject(e);
    });

    // Standard A4 Portrait dimensions: 210mm x 297mm
    const pdf = new jsPDF({
      orientation: "portrait",
      unit: "mm",
      format: "a4",
      compress: true,
    });

    const pageWidth = 210;
    const pageHeight = 297;
    const margin = options?.marginMm ?? 5; // 5mm clean margin -> 200mm x 287mm printable area
    const printableWidth = pageWidth - margin * 2;
    const printableHeight = pageHeight - margin * 2;

    let finalWidth = printableWidth;
    let finalHeight = (img.naturalHeight * finalWidth) / img.naturalWidth;

    if (finalHeight > printableHeight) {
      const scaleFactor = printableHeight / finalHeight;
      finalHeight = printableHeight;
      finalWidth = finalWidth * scaleFactor;
    }

    const posX = margin + (printableWidth - finalWidth) / 2;
    const posY = margin;

    pdf.addImage(imgData, "JPEG", posX, posY, finalWidth, finalHeight, undefined, "FAST");

    const cleanFilename = filename.toLowerCase().endsWith(".pdf") ? filename : `${filename}.pdf`;
    pdf.save(cleanFilename);
    return true;
  } catch (err) {
    console.error("[pdfGenerator] Direct PDF export failed:", err);
    return false;
  } finally {
    if (!hadCaptureClass) {
      element.classList.remove("ut-pdf-capture");
    }
  }
}
