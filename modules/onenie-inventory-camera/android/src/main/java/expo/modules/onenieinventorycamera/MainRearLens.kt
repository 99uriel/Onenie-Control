package expo.modules.onenieinventorycamera

import kotlin.math.abs

internal data class LensOptics(
  val id: String,
  val widthMm: Float,
  val heightMm: Float,
  val focalLengthsMm: List<Float>
)

// Pin a physical lens only when its sensor and optics uniquely match the default rear camera.
internal fun matchingMainRearLens(reference: LensOptics, candidates: List<LensOptics>): String? {
  fun matches(a: Float, b: Float, tolerance: Float) = a > 0 && b > 0 && abs(a - b) <= a * tolerance

  return candidates.singleOrNull { lens ->
    matches(reference.widthMm, lens.widthMm, 0.08f) &&
      matches(reference.heightMm, lens.heightMm, 0.08f) &&
      reference.focalLengthsMm.any { focal ->
        lens.focalLengthsMm.any { matches(focal, it, 0.08f) }
      }
  }?.id
}
