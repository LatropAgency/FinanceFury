/** Blob download helper — Settings exports and portfolio CSV exports. */
export function downloadFile(name: string, content: string, mime = "text/plain"): void {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}