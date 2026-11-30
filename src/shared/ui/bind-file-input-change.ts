/**
 * Native `change` listener for file inputs.
 * React's delegated onChange often misses DataTransfer FileList assignment
 * (folder / programmatic picks). Snapshot files before the input is cleared.
 */
export function bindFileInputChange(
  input: HTMLInputElement | null,
  onFiles: (files: File[]) => void,
): () => void {
  if (!input) return () => undefined;
  const handler = () => {
    const files = Array.from(input.files ?? []);
    if (!files.length) return;
    onFiles(files);
    queueMicrotask(() => {
      input.value = '';
    });
  };
  input.addEventListener('change', handler);
  return () => input.removeEventListener('change', handler);
}
