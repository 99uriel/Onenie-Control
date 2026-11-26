package expo.modules.onenieinventorycamera

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

data class FocusPoint(
  @Field val x: Double = 0.5,
  @Field val y: Double = 0.5,
  @Field val request: Int = 0
) : Record

class InventoryCameraModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("OnenieInventoryCamera")

    View(InventoryCameraView::class) {
      Events("onCameraReady", "onCameraError", "onBarcode", "onFocusResult")
      Prop("torch") { view: InventoryCameraView, enabled: Boolean -> view.setTorch(enabled) }
      Prop("zoomRatio") { view: InventoryCameraView, ratio: Float -> view.setZoom(ratio) }
      Prop("exposureIndex") { view: InventoryCameraView, index: Int -> view.setExposure(index) }
      Prop("focusPoint") { view: InventoryCameraView, point: FocusPoint? -> view.focus(point) }
    }
  }
}
