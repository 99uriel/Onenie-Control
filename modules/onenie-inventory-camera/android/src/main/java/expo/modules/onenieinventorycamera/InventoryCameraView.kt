package expo.modules.onenieinventorycamera

import android.annotation.SuppressLint
import android.content.Context
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.hardware.camera2.CaptureResult
import android.hardware.camera2.TotalCaptureResult
import android.os.Build
import android.util.Log
import android.view.ViewGroup
import androidx.camera.camera2.interop.Camera2CameraInfo
import androidx.camera.camera2.interop.Camera2Interop
import androidx.camera.camera2.interop.ExperimentalCamera2Interop
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.CameraState
import androidx.camera.core.ExperimentalGetImage
import androidx.camera.core.FocusMeteringAction
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.Preview
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.Observer
import com.google.mlkit.vision.barcode.BarcodeScanner
import com.google.mlkit.vision.barcode.BarcodeScannerOptions
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.common.InputImage
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.util.concurrent.TimeUnit

@androidx.annotation.OptIn(ExperimentalCamera2Interop::class, ExperimentalGetImage::class)
class InventoryCameraView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout = true
  private val onCameraReady by EventDispatcher()
  private val onCameraError by EventDispatcher()
  private val onBarcode by EventDispatcher()
  private val onFocusResult by EventDispatcher()
  private val mainExecutor = ContextCompat.getMainExecutor(context)
  private val previewView = PreviewView(context).apply {
    implementationMode = PreviewView.ImplementationMode.COMPATIBLE
    scaleType = PreviewView.ScaleType.FILL_CENTER
  }
  private var provider: ProcessCameraProvider? = null
  private var camera: Camera? = null
  private var preview: Preview? = null
  private var analysis: ImageAnalysis? = null
  private var scanner: BarcodeScanner? = null
  private var cameraStateObserver: Observer<CameraState>? = null
  private var session = 0
  private var focusRequest: Int? = null
  private var torch = false
  private var zoomRatio = 1f
  private var exposureIndex = 0

  init {
    addView(previewView, LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    previewView.measure(widthMeasureSpec, heightMeasureSpec)
    setMeasuredDimension(previewView.measuredWidth, previewView.measuredHeight)
  }

  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    val width = right - left
    val height = bottom - top
    previewView.measure(
      MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
      MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY)
    )
    previewView.layout(0, 0, width, height)
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    val currentSession = ++session
    val future = ProcessCameraProvider.getInstance(context.applicationContext)
    future.addListener({
      if (session != currentSession) return@addListener
      try {
        val owner = checkNotNull(appContext.currentActivity as? LifecycleOwner)
        open(future.get(), owner, currentSession)
      } catch (error: Exception) {
        reportError(error)
      }
    }, mainExecutor)
  }

  override fun onDetachedFromWindow() {
    session++
    release()
    super.onDetachedFromWindow()
  }

  fun setTorch(enabled: Boolean) {
    torch = enabled
    camera?.let { if (it.cameraInfo.hasFlashUnit()) it.cameraControl.enableTorch(enabled) }
  }

  fun setZoom(ratio: Float) {
    zoomRatio = ratio
    camera?.let { active ->
      val maximum = active.cameraInfo.zoomState.value?.maxZoomRatio ?: 1f
      active.cameraControl.setZoomRatio(ratio.coerceIn(1f, maximum.coerceAtLeast(1f)))
    }
  }

  fun setExposure(index: Int) {
    exposureIndex = index
    camera?.let { active ->
      val state = active.cameraInfo.exposureState
      if (state.isExposureCompensationSupported) {
        val range = state.exposureCompensationRange
        active.cameraControl.setExposureCompensationIndex(index.coerceIn(range.lower, range.upper))
      }
    }
  }

  fun focus(point: FocusPoint?) {
    val active = camera ?: return
    if (point == null || point.request == focusRequest) return
    focusRequest = point.request
    val target = previewView.meteringPointFactory.createPoint(
      point.x.coerceIn(0.0, 1.0).toFloat() * previewView.width,
      point.y.coerceIn(0.0, 1.0).toFloat() * previewView.height
    )
    val action = FocusMeteringAction.Builder(target, FocusMeteringAction.FLAG_AF)
      .setAutoCancelDuration(3, TimeUnit.SECONDS)
      .build()
    if (!active.cameraInfo.isFocusMeteringSupported(action)) {
      onFocusResult(mapOf("status" to "unavailable"))
      return
    }
    val result = active.cameraControl.startFocusAndMetering(action)
    result.addListener({
      if (camera !== active || focusRequest != point.request) return@addListener
      val focused = runCatching { result.get().isFocusSuccessful }.getOrDefault(false)
      onFocusResult(mapOf("status" to if (focused) "focused" else "retry"))
    }, mainExecutor)
  }

  @SuppressLint("UnsafeOptInUsageError")
  private fun open(provider: ProcessCameraProvider, owner: LifecycleOwner, currentSession: Int, allowPin: Boolean = true) {
    this.provider = provider
    val defaultSelector = CameraSelector.DEFAULT_BACK_CAMERA
    val defaultInfo = defaultSelector.filter(provider.availableCameraInfos).first()
    val logicalId = Camera2CameraInfo.from(defaultInfo).cameraId
    val manager = context.getSystemService(CameraManager::class.java)
    val characteristics = manager?.getCameraCharacteristics(logicalId)
    val physicalIds = if (Build.VERSION.SDK_INT >= 28) characteristics?.physicalCameraIds.orEmpty() else emptySet()
    val physicalId = if (allowPin && manager != null) {
      characteristics?.optics(logicalId)?.let { reference ->
        matchingMainRearLens(reference, physicalIds.mapNotNull { id ->
          runCatching { manager.getCameraCharacteristics(id).optics(id) }.getOrNull()
        })
      }
    } else null

    val previewBuilder = Preview.Builder()
    if (Build.VERSION.SDK_INT >= 29 && physicalIds.isNotEmpty()) {
      Camera2Interop.Extender(previewBuilder).setSessionCaptureCallback(object : CameraCaptureSession.CaptureCallback() {
        private var lastPhysicalId: String? = null

        override fun onCaptureCompleted(session: CameraCaptureSession, request: CaptureRequest, result: TotalCaptureResult) {
          val activeId = result.get(CaptureResult.LOGICAL_MULTI_CAMERA_ACTIVE_PHYSICAL_ID) ?: return
          if (activeId == lastPhysicalId) return
          lastPhysicalId = activeId
          Log.i(TAG, "Android active physical camera: $activeId (logical $logicalId)")
        }
      })
    }
    val previewUseCase = previewBuilder.build().also { it.surfaceProvider = previewView.surfaceProvider }
    val analysisUseCase = ImageAnalysis.Builder()
      .setResolutionSelector(ResolutionSelector.Builder().setResolutionStrategy(ResolutionStrategy.HIGHEST_AVAILABLE_STRATEGY).build())
      .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
      .build()
    preview = previewUseCase
    analysis = analysisUseCase
    var pinnedId: String? = null
    camera = if (physicalId != null) {
      val selector = CameraSelector.Builder().requireLensFacing(CameraSelector.LENS_FACING_BACK)
        .addCameraFilter { cameras -> cameras.filter { Camera2CameraInfo.from(it).cameraId == logicalId } }
        .setPhysicalCameraId(physicalId).build()
      try {
        provider.bindToLifecycle(owner, selector, previewUseCase, analysisUseCase).also { pinnedId = physicalId }
      } catch (error: IllegalArgumentException) {
        Log.w(TAG, "Physical camera $physicalId unavailable; trying default rear camera", error)
        provider.unbind(previewUseCase, analysisUseCase)
        provider.bindToLifecycle(owner, defaultSelector, previewUseCase, analysisUseCase)
      }
    } else {
      provider.bindToLifecycle(owner, defaultSelector, previewUseCase, analysisUseCase)
    }

    val active = checkNotNull(camera)
    val info = active.cameraInfo
    val exposure = info.exposureState
    val range = exposure.exposureCompensationRange
    val maximumZoom = info.zoomState.value?.maxZoomRatio ?: 1f
    Log.i(TAG, "Inventory camera: logical=$logicalId, pinned=$pinnedId, physical=$physicalIds, exposure=$range")
    val ready = mapOf(
      "mainLensPinned" to (pinnedId != null),
      "torchSupported" to info.hasFlashUnit(),
      "minExposure" to range.lower,
      "maxExposure" to range.upper,
      "exposureStep" to (exposure.exposureCompensationStep.toDouble().takeIf { it.isFinite() } ?: 0.0),
      "maxZoom" to maximumZoom,
    )
    setTorch(torch)
    setZoom(zoomRatio)
    setExposure(exposureIndex)
    val reader = BarcodeScanning.getClient(BarcodeScannerOptions.Builder().setBarcodeFormats(
      Barcode.FORMAT_QR_CODE, Barcode.FORMAT_CODE_39, Barcode.FORMAT_CODE_128, Barcode.FORMAT_PDF417
    ).build())
    scanner = reader
    analysisUseCase.setAnalyzer(mainExecutor) { frame ->
      val image = frame.image
      if (image == null || session != currentSession) {
        frame.close()
        return@setAnalyzer
      }
      try {
          reader.process(InputImage.fromMediaImage(image, frame.imageInfo.rotationDegrees))
            .addOnCompleteListener(mainExecutor) { result ->
              try {
                if (result.isSuccessful && camera === active && session == currentSession) {
                  result.result.firstNotNullOfOrNull { it.rawValue }?.let { onBarcode(mapOf("data" to it)) }
                }
              } finally {
                frame.close()
              }
            }
      } catch (error: IllegalStateException) {
        frame.close()
        if (camera === active && session == currentSession) reportError(error)
      }
    }

    val observer = Observer<CameraState> { state ->
      when {
        state.error?.code == CameraState.ERROR_STREAM_CONFIG && pinnedId != null -> {
          release()
          try {
            open(provider, owner, currentSession, allowPin = false)
          } catch (error: Exception) {
            reportError(error)
          }
        }
        state.error?.code == CameraState.ERROR_STREAM_CONFIG -> reportError(IllegalStateException("Unsupported camera stream"))
        state.type == CameraState.Type.OPEN -> onCameraReady(ready)
      }
    }
    cameraStateObserver = observer
    info.cameraState.observe(owner, observer)
  }

  private fun reportError(error: Exception) {
    release()
    Log.w(TAG, "Could not open inventory camera", error)
    onCameraError(emptyMap<String, String>())
  }

  private fun release() {
    cameraStateObserver?.let { camera?.cameraInfo?.cameraState?.removeObserver(it) }
    analysis?.clearAnalyzer()
    val useCases = listOfNotNull(preview, analysis).toTypedArray()
    if (useCases.isNotEmpty()) provider?.unbind(*useCases)
    scanner?.close()
    provider = null
    preview = null
    analysis = null
    camera = null
    scanner = null
    cameraStateObserver = null
    focusRequest = null
  }

  private fun CameraCharacteristics.optics(id: String): LensOptics? {
    val sensor = get(CameraCharacteristics.SENSOR_INFO_PHYSICAL_SIZE) ?: return null
    val lengths = get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS) ?: return null
    return LensOptics(id, sensor.width, sensor.height, lengths.toList())
  }

  private companion object {
    const val TAG = "OnenieInventoryCamera"
  }
}
