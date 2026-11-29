declare module 'pdfmake/build/pdfmake.js' {
  const pdf: { createPdf(definition: object, layouts: object, fonts: object, files: object): { getStream(): import('node:stream').Readable & { end(): void } } };
  export default pdf;
}
declare module 'pdfmake/build/vfs_fonts.js' { const files: Record<string, string>; export default files; }
