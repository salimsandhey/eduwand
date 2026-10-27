import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";

// Writes text (a CSV, say) to the cache and opens the phone's share sheet for it.
export async function shareTextFile(fileName: string, contents: string, mimeType: string, dialogTitle: string): Promise<void> {
  const fileUri = `${FileSystem.cacheDirectory}${fileName}`;
  await FileSystem.writeAsStringAsync(fileUri, contents, { encoding: FileSystem.EncodingType.UTF8 });
  await openShareSheet(fileUri, mimeType, dialogTitle);
}

// Downloads a file from the API (sending the login token) and opens the share sheet for it.
export async function downloadAndShareFile(url: string, accessToken: string, fileName: string, mimeType: string, dialogTitle: string): Promise<void> {
  const fileUri = `${FileSystem.cacheDirectory}${fileName}`;
  const result = await FileSystem.downloadAsync(url, fileUri, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (result.status >= 400) throw new Error("Couldn't download the report. Please try again.");
  await openShareSheet(fileUri, mimeType, dialogTitle);
}

async function openShareSheet(fileUri: string, mimeType: string, dialogTitle: string): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) throw new Error(`Saved to ${fileUri}, but sharing isn't available on this device.`);
  await Sharing.shareAsync(fileUri, {
    mimeType,
    dialogTitle,
    UTI: mimeType === "application/pdf" ? "com.adobe.pdf" : "public.comma-separated-values-text",
  });
}

