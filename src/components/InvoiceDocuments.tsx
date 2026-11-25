import { useState } from "react";
import { requireOptionalNativeModule } from "expo";
import { File } from "expo-file-system";
import { Modal, Pressable, SafeAreaView, ScrollView, Text, View } from "react-native";
import { colors } from "../theme/tokens";
import { Heading } from "./Heading";

export type InvoiceDocument = {
  id: string;
  kind: "XML" | "PDF" | "OC";
  original_name: string;
  local_uri: string | null;
  sha256: string | null;
  backup_status: string;
};

const backupLabels: Record<string, string> = {
  PENDIENTE: "Respaldo pendiente", SINCRONIZANDO: "Respaldo en proceso",
  VERIFICADO: "Respaldo verificado", ERROR: "Error de respaldo",
};

export function InvoiceDocuments({ documents }: { documents: InvoiceDocument[] }) {
  const [error, setError] = useState("");
  const [xml, setXml] = useState<{ name: string; text: string; truncated: boolean } | null>(null);
  const open = async (document: InvoiceDocument) => {
    setError("");
    try {
      const file = document.local_uri ? new File(document.local_uri) : null;
      if (!file?.exists) throw new Error("El archivo local ya no está disponible.");
      if (document.kind === "XML") {
        const content = await file.text();
        const previewLength = 64_000;
        setXml({ name: document.original_name, text: content.slice(0, previewLength), truncated: content.length > previewLength });
        return;
      }
      const native = requireOptionalNativeModule<{ openDocument(uri: string, mime: string): Promise<void> }>("OneniePdf");
      if (!native) throw new Error("Abrir archivos requiere una compilación Android de Onenie.");
      await native.openDocument(file.uri, "application/pdf");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo abrir el archivo.");
    }
  };

  return <View style={{ padding: 16, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 8 }}>
    <Heading title="Archivos y resguardo" />
    {documents.length === 0 ? <Text style={{ color: colors.muted }}>Sin XML ni PDF asociado.</Text> : null}
    {documents.map((document) => {
      const label = document.kind === "OC" ? "PDF de la OC" : document.kind;
      const available = document.local_uri ? new File(document.local_uri).exists : false;
      return <View key={`${document.kind}:${document.id}`} style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.border, gap: 4 }}>
        <Text selectable style={{ color: colors.text }}>{label} · {document.original_name}</Text>
        <Text style={{ color: colors.muted }}>{available ? "Copia privada en este dispositivo" : "Copia local no disponible"} · {backupLabels[document.backup_status] ?? document.backup_status}</Text>
        {document.sha256 ? <Text selectable style={{ color: colors.muted }}>SHA-256 {document.sha256}</Text> : null}
        <Pressable accessibilityRole="button" disabled={!available} onPress={() => void open(document)} style={{ minHeight: 44, justifyContent: "center", opacity: available ? 1 : 0.5 }}>
          <Text style={{ color: colors.accent }}>Abrir {label}</Text>
        </Pressable>
      </View>;
    })}
    {error ? <Text accessibilityRole="alert" style={{ color: colors.attention }}>{error}</Text> : null}
    <Modal visible={xml !== null} animationType="slide" onRequestClose={() => setXml(null)}>
      <SafeAreaView style={{ flex: 1, padding: 16, backgroundColor: colors.background }}>
        <Pressable accessibilityRole="button" onPress={() => setXml(null)} style={{ minHeight: 44, justifyContent: "center" }}>
          <Text style={{ color: colors.accent }}>Cerrar XML</Text>
        </Pressable>
        <Heading title={xml?.name ?? "XML"} />
        {xml?.truncated ? <Text style={{ color: colors.pending }}>Vista previa de los primeros 64 000 caracteres.</Text> : null}
        <ScrollView contentContainerStyle={{ paddingVertical: 12 }}>
          <Text selectable style={{ color: colors.text, fontFamily: "monospace" }}>{xml?.text}</Text>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  </View>;
}
