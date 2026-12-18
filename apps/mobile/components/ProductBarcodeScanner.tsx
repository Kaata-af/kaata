import { Ionicons } from "@expo/vector-icons";
import { Camera, CameraView, type BarcodeSettings } from "expo-camera";
import { useIsFocused } from "expo-router";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  AppState,
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { getAppLockPrivacy } from "../lib/app-lock-privacy";
import { colors } from "../lib/colors";
import { textDir, useIsRTL } from "../lib/direction";
import { getLocale, t } from "../lib/i18n";
import { scannedProductCode } from "../lib/product-barcode";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { Button } from "./Button";
import { ProtectedModal } from "./ProtectedModal";
import { ScreenHeader } from "./SettingsScreen";
import { useSheetMotionPreference } from "./SheetBackdrop";
import { SheetSurface } from "./SheetSurface";
import { LoadingIndicator } from "./LoadingIndicator";

const settings: BarcodeSettings = {
  barcodeTypes: ["ean13", "ean8", "upc_a", "upc_e", "code128"],
};
const labels = {
  en: {
    title: "Scan product barcode",
    ready: "Point the camera at the barcode on the product.",
    denied: "Camera access is off. You can still type the product code.",
    invalid: "This barcode can’t be used as a product code.",
    manual: "Type code instead",
  },
  fa: {
    title: "اسکن بارکد جنس",
    ready: "کمره را به طرف بارکد روی جنس بگیرید.",
    denied: "دسترسی به کمره بسته است. می‌توانید کُد جنس را بنویسید.",
    invalid: "این بارکد را نمی‌توان به‌عنوان کُد جنس استفاده کرد.",
    manual: "نوشتن کُد",
  },
  ps: {
    title: "د توکي بارکوډ سکین کړئ",
    ready: "کمره د توکي بارکوډ ته ونیسئ.",
    denied: "کمرې ته لاسرسی نشته. د توکي کوډ لیکلی شئ.",
    invalid: "دا بارکوډ د توکي د کوډ په توګه نه شي کارېدلی.",
    manual: "کوډ ولیکئ",
  },
};

type Scan = { phase: "asking" | "ready" | "denied" | "invalid" | "failed" };

export function ProductBarcodeScanner({
  onScan,
  disabled = false,
}: {
  onScan: (code: string) => void;
  disabled?: boolean;
}) {
  const rtl = useIsRTL();
  const copy = labels[getLocale()];
  const reduced = useSheetMotionPreference();
  const focused = useIsFocused();
  const [scan, setScan] = useState<Scan | null>(null);
  // The native camera can deliver more than one frame before React unmounts
  // it. Invalidate the old callback synchronously, including after a retry.
  const current = useRef<Scan | null>(null);
  const show = (next: Scan | null) => {
    current.current = next;
    setScan(next);
  };
  useLayoutEffect(() => {
    if (!focused || disabled) show(null);
    return () => {
      current.current = null;
    };
  }, [focused, disabled]);
  useEffect(() => {
    if (scan?.phase !== "ready") return;
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "background" && current.current === scan) show(null);
    });
    return () => sub.remove();
  }, [scan]);

  async function start() {
    if (disabled || !focused || current.current || getAppLockPrivacy()) return;
    Keyboard.dismiss();
    const attempt: Scan = { phase: "asking" };
    show(attempt);
    try {
      const permission = await Camera.requestCameraPermissionsAsync();
      if (current.current === attempt) show({ phase: permission.granted ? "ready" : "denied" });
    } catch {
      if (current.current === attempt) show({ phase: "failed" });
    }
  }
  const close = () => {
    if (current.current === scan) show(null);
  };
  return (
    <>
      <Pressable
        testID="product-scan"
        accessibilityRole="button"
        accessibilityLabel={copy.title}
        disabled={disabled || !!scan}
        onPress={start}
        style={({ pressed }) => [s.button, (disabled || pressed) && s.dim]}
      >
        {scan?.phase === "asking" ? (
          <LoadingIndicator color={colors.textEmphasis} />
        ) : (
          <Ionicons name="barcode-outline" size={24} color={colors.textEmphasis} />
        )}
      </Pressable>
      {focused && !disabled && scan && scan.phase !== "asking" && (
        <ProtectedModal
          sheet="dismissible"
          visible
          animationType={reduced ? "none" : "slide"}
          onRequestClose={close}
        >
          <SheetSurface fullScreen style={s.page}>
            <ScreenHeader title={copy.title} isRTL={rtl} onBack={close} />
            <View style={s.content}>
              {scan.phase === "ready" && (
                <View style={s.frame}>
                  <CameraView
                    style={StyleSheet.absoluteFill}
                    facing="back"
                    barcodeScannerSettings={settings}
                    onMountError={() => {
                      if (current.current === scan) show({ phase: "failed" });
                    }}
                    onBarcodeScanned={({ type, data }) => {
                      if (
                        current.current !== scan ||
                        AppState.currentState !== "active" ||
                        getAppLockPrivacy()
                      )
                        return;
                      const code = scannedProductCode(type, data);
                      if (!code) return show({ phase: "invalid" });
                      close();
                      onScan(code);
                    }}
                  />
                </View>
              )}
              <Text style={[s.message, textDir(rtl)]} accessibilityLiveRegion="polite">
                {scan.phase === "failed" ? t("peopleQr.cameraFailed") : copy[scan.phase]}
              </Text>
              <Button label={copy.manual} variant="secondary" onPress={close} />
            </View>
          </SheetSurface>
        </ProtectedModal>
      )}
    </>
  );
}

const s = StyleSheet.create({
  button: {
    width: TOUCH_MIN,
    minHeight: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "center",
  },
  dim: { opacity: 0.5 },
  page: { flex: 1, backgroundColor: colors.bgDefault },
  content: { flex: 1, justifyContent: "center", gap: space.lg, padding: space.lg },
  frame: { flex: 1, maxHeight: 320, borderRadius: radius.lg, overflow: "hidden" },
  message: { ...typography.body, color: colors.textDefault },
});
