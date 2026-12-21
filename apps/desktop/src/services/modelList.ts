import { invoke } from "@tauri-apps/api/core";

/** Asks the endpoint which models it offers (done natively: the webview cannot call arbitrary APIs). */
export async function fetchModelList(baseUrl: string, apiKey: string): Promise<string[]> {
  return invoke<string[]>("list_models", { baseUrl, apiKey });
}
