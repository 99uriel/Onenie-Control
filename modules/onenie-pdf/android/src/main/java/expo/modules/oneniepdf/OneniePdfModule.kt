package expo.modules.oneniepdf

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Intent
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.Build
import android.os.ParcelFileDescriptor
import androidx.core.content.FileProvider
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

class OnenieDocumentProvider : FileProvider()

class OneniePdfModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("OneniePdf")
    AsyncFunction("shareInventoryWorkbook") { uri: String ->
      val activity = checkNotNull(appContext.currentActivity) { "Vuelve a la jornada y abre el Excel de nuevo." }
      val file = File(requireNotNull(Uri.parse(uri).path)).canonicalFile
      val root = File(activity.cacheDir, "OnenieInventoryExports").canonicalFile
      require(file.path.startsWith(root.path + File.separator) && file.isFile && file.extension == "xlsx") {
        "El Excel de la jornada ya no está disponible."
      }
      val content = FileProvider.getUriForFile(activity, "${activity.packageName}.onenie.documents", file)
      val send = Intent(Intent.ACTION_SEND).apply {
        type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        putExtra(Intent.EXTRA_STREAM, content)
        clipData = ClipData.newRawUri(file.name, content)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      activity.startActivity(Intent.createChooser(send, "Compartir o enviar Excel"))
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("openDocument") { uri: String, mime: String ->
      val activity = checkNotNull(appContext.currentActivity) { "Regresa a la ficha y vuelve a intentarlo." }
      val path = requireNotNull(Uri.parse(uri).path)
      val file = File(path).canonicalFile
      val root = File(activity.filesDir, "Onenie").canonicalFile
      require(file.path.startsWith(root.path + File.separator) && file.isFile) { "El archivo local ya no está disponible." }
      require(mime == "application/xml" || mime == "application/pdf") { "Formato de archivo no admitido." }
      val content = FileProvider.getUriForFile(activity, "${activity.packageName}.onenie.documents", file)
      val intent = Intent(Intent.ACTION_VIEW)
        .setDataAndType(content, mime)
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      try {
        activity.startActivity(intent)
      } catch (error: ActivityNotFoundException) {
        throw IllegalStateException("No hay una aplicación instalada para abrir este archivo.", error)
      }
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("readText") { uri: String ->
      check(Build.VERSION.SDK_INT >= 35) { "La lectura del PDF requiere Android 15 o posterior." }
      val path = requireNotNull(Uri.parse(uri).path)
      val descriptor = ParcelFileDescriptor.open(File(path), ParcelFileDescriptor.MODE_READ_ONLY)
      val renderer = try {
        PdfRenderer(descriptor)
      } catch (error: Exception) {
        descriptor.close()
        throw error
      }
      renderer.use { pdf ->
        require(pdf.pageCount in 1..50) { "La OC debe tener de 1 a 50 páginas." }
        (0 until pdf.pageCount).map { index ->
          pdf.openPage(index).use { page ->
            page.textContents.joinToString("\n") { it.text }
          }
        }
      }
    }
  }
}
