import type { ComponentProps } from "react";
import { useEffect, useRef } from "react";
import { Modal as NativeModal, Platform } from "react-native";
import { getAppLockPrivacy, useAppLockPrivacy } from "../lib/app-lock-privacy";
import { getAndroidCaptureBlocked, useAndroidCaptureBlocked } from "../lib/app-lock-screen-privacy";
import { PageSheetFrame, type SheetMode } from "./PageSheet";

type ShowEvent = Parameters<NonNullable<ComponentProps<typeof NativeModal>["onShow"]>>[0];
type NativeProps = ComponentProps<typeof NativeModal>;
type Props =
  | (NativeProps & { sheet?: never })
  | (Omit<NativeProps, "onRequestClose"> & { sheet: SheetMode; onRequestClose: () => void });

const blockedNow = () => getAppLockPrivacy() || getAndroidCaptureBlocked();

/** Preserve sheet owners/drafts, but never expose their contents while locked.
 * iOS retains an existing presentation underneath the full-window lock cover:
 * rapidly dismissing/re-presenting UIKit controllers can lose the sheet. */
export function ProtectedModal(props: Props) {
  const { sheet, ...nativeProps } = props;
  const fullScreen = !!sheet && props.presentationStyle === "fullScreen";
  const captureBlocked = useAndroidCaptureBlocked();
  const blocked = useAppLockPrivacy() || captureBlocked;
  const requestedVisible = props.visible !== false;
  const ios = Platform.OS === "ios";
  const mounted = useRef(true);
  const latestProps = useRef(props);
  latestProps.current = props;
  const privacyDismissPending = useRef(false);
  const presentation = useRef({
    blocked,
    visible: requestedVisible,
    nativeVisible: false,
    version: 0,
    nativeVersion: 0,
    showed: false,
    pendingShow: null as { event: ShowEvent; nativeVersion: number } | null,
  });
  // Android dialogs inherit the activity's secure flag when created. Wait
  // until release before restoring them. iOS keeps existing sheets underneath
  // the lock cover to preserve the native presentation.
  const nativeVisible =
    requestedVisible && (!blocked || (ios && presentation.current.nativeVisible));
  const nativeChanged = presentation.current.nativeVisible !== nativeVisible;
  if (
    presentation.current.blocked !== blocked ||
    presentation.current.visible !== requestedVisible ||
    nativeChanged
  )
    presentation.current = {
      ...presentation.current,
      blocked,
      visible: requestedVisible,
      nativeVisible,
      version: presentation.current.version + 1,
      ...(nativeChanged
        ? {
            nativeVersion: presentation.current.nativeVersion + 1,
            showed: false,
            pendingShow: null,
          }
        : {}),
    };
  const { version, nativeVersion } = presentation.current;
  const current = () =>
    mounted.current && presentation.current.version === version && !blockedNow();
  if (!ios && blocked && requestedVisible) privacyDismissPending.current = true;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    const current = presentation.current;
    const pending = current.pendingShow;
    if (
      !mounted.current ||
      blocked ||
      blockedNow() ||
      !nativeVisible ||
      !requestedVisible ||
      !pending ||
      pending.nativeVersion !== current.nativeVersion ||
      current.showed
    )
      return;
    current.pendingShow = null;
    current.showed = true;
    privacyDismissPending.current = false;
    latestProps.current.onShow?.(pending.event);
  }, [blocked, nativeVisible, requestedVisible, nativeVersion]);

  const requestSheetClose = () => {
    const latest = latestProps.current;
    if (current() && nativeVisible && latest.sheet && latest.sheet !== "locked")
      latest.onRequestClose();
  };
  // UIKit calls onRequestClose after an unrestricted swipe, or on an
  // attempted swipe when dismissal is guarded. Never let it discard a draft.
  const sheetPresentation = !sheet
    ? undefined
    : fullScreen
      ? ios
        ? {
            presentationStyle: "fullScreen" as const,
            transparent: false,
            allowSwipeDismissal: false,
          }
        : {
            // Android's nontransparent RN modal adds native window dimming.
            // The custom editor frame provides the opaque surface instead.
            presentationStyle: "overFullScreen" as const,
            transparent: true,
            statusBarTranslucent: true,
            navigationBarTranslucent: true,
          }
      : ios
        ? {
            presentationStyle: "pageSheet" as const,
            allowSwipeDismissal: !blocked && sheet === "dismissible",
          }
        : { transparent: true, statusBarTranslucent: true };
  return (
    <NativeModal
      {...nativeProps}
      {...sheetPresentation}
      visible={nativeVisible}
      animationType={blocked ? "none" : props.animationType}
      onShow={(event) => {
        const state = presentation.current;
        if (
          !mounted.current ||
          state.nativeVersion !== nativeVersion ||
          !state.nativeVisible ||
          !state.visible ||
          state.showed
        )
          return;
        if (state.blocked || blockedNow()) {
          state.pendingShow = { event, nativeVersion };
          return;
        }
        state.pendingShow = null;
        state.showed = true;
        privacyDismissPending.current = false;
        latestProps.current.onShow?.(event);
      }}
      onDismiss={() => {
        if (presentation.current.version !== version) return;
        const hiddenForPrivacy = privacyDismissPending.current;
        privacyDismissPending.current = false;
        if (!hiddenForPrivacy && current()) props.onDismiss?.();
      }}
      onRequestClose={(event) => {
        if (sheet) requestSheetClose();
        else if (current() && nativeVisible && requestedVisible) props.onRequestClose?.(event);
      }}
    >
      {blocked ? null : sheet ? (
        <PageSheetFrame mode={sheet} close={requestSheetClose} fullScreen={fullScreen}>
          {props.children}
        </PageSheetFrame>
      ) : (
        props.children
      )}
    </NativeModal>
  );
}
