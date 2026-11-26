import { requireNativeView, requireOptionalNativeModule } from "expo";
import { Platform, type NativeSyntheticEvent, type ViewProps } from "react-native";

export type InventoryCameraCapabilities = {
  mainLensPinned: boolean;
  torchSupported: boolean;
  minExposure: number;
  maxExposure: number;
  exposureStep: number;
  maxZoom: number;
};

export type FocusPoint = { x: number; y: number; request: number };
export type FocusStatus = "focused" | "retry" | "unavailable";

type InventoryCameraProps = ViewProps & {
  torch: boolean;
  zoomRatio: number;
  exposureIndex: number;
  focusPoint: FocusPoint | null;
  onCameraReady: (event: NativeSyntheticEvent<InventoryCameraCapabilities>) => void;
  onCameraError: () => void;
  onBarcode: (event: NativeSyntheticEvent<{ data: string }>) => void;
  onFocusResult: (event: NativeSyntheticEvent<{ status: FocusStatus }>) => void;
};

const moduleName = "OnenieInventoryCamera";
export const InventoryCamera = Platform.OS === "android" && requireOptionalNativeModule(moduleName)
  ? requireNativeView<InventoryCameraProps>(moduleName)
  : null;
