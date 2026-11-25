import * as Crypto from "expo-crypto";
import * as DocumentPicker from "expo-document-picker";
import { Directory, File, Paths } from "expo-file-system";
import { requireOptionalNativeModule } from "expo";
import { extractOrderAmounts } from "./orderAmounts";

export async function pickOrderPdf() {
  const result = await DocumentPicker.getDocumentAsync({ type: "application/pdf", copyToCacheDirectory: true });
  if (result.canceled) return null;
  const asset = result.assets[0];
  const file = new File(asset.uri);
  try {
    if (!file.size || file.size > 10 * 1024 * 1024) throw new Error("Selecciona un PDF de hasta 10 MB.");
    const native = requireOptionalNativeModule<{ readText(uri: string): Promise<string[]> }>("OneniePdf");
    if (!native) throw new Error("La lectura de PDF requiere una compilación Android de Onenie.");
    const pages = await native.readText(file.uri);
    if (!pages.some((page) => page.trim())) throw new Error("El PDF no contiene texto seleccionable.");
    if (/\b(?:USD|EUR|D[oó]lares|US\$)/i.test(pages.join("\n"))) {
      throw new Error("El PDF indica una moneda distinta de MXN.");
    }
    return { bytes: await file.bytes(), name: asset.name, amounts: extractOrderAmounts(pages) };
  } finally {
    try { file.delete(); } catch { /* Android eliminará la copia temporal. */ }
  }
}

export async function storeOrderPdf(bytes: Uint8Array, name: string) {
  const id = Crypto.randomUUID();
  const folder = new Directory(Paths.document, "Onenie", "OC");
  folder.create({ intermediates: true, idempotent: true });
  const file = new File(folder, `${id}.pdf`);
  const hash = async (content: Uint8Array) => {
    const digest = await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, Uint8Array.from(content));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  };
  try {
    const sha256 = await hash(bytes);
    file.write(bytes);
    if (await hash(await file.bytes()) !== sha256) throw new Error("Falló la verificación de la copia local de la OC.");
    return { document: { id, name, uri: file.uri, sha256, size: bytes.length }, file };
  } catch (error) {
    if (file.exists) file.delete();
    throw error;
  }
}
