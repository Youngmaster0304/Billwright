declare module "pdfjs-dist/legacy/build/pdf.mjs" {
  export const getDocument: (src: {
    data: Uint8Array;
    useSystemFonts?: boolean;
    isEvalSupported?: boolean;
  }) => {
    promise: Promise<{
      numPages: number;
      getPage: (n: number) => Promise<{
        getTextContent: () => Promise<{
          items: Array<{ str?: string; hasEOL?: boolean }>;
        }>;
      }>;
      destroy: () => Promise<void>;
    }>;
  };
}
