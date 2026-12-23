/**
 * Tauri's dialog plugin replaces window.confirm with an async version, so the raw
 * return value is a Promise (always truthy) in the app and a boolean in a browser.
 */
export async function confirmAction(message: string): Promise<boolean> {
  return (await (window.confirm(message) as boolean | Promise<boolean>)) === true;
}
