import { Ionicons } from "@expo/vector-icons";
import { File } from "expo-file-system";
import { requireOptionalNativeModule } from "expo-modules-core";
import { useFocusEffect, useRouter } from "expo-router";
import { usePro } from "../lib/pro";
import { proCopy } from "../lib/pro-copy";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AppState,
  Image,
  Keyboard,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { GoldFeatureButton } from "./GoldFeatureButton";
import { ProtectedModal as Modal } from "./ProtectedModal";
import { getAppLockPrivacy } from "../lib/app-lock-privacy";
import { colors } from "../lib/colors";
import { usePrimary } from "../lib/primary-theme";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { getLocale, t } from "../lib/i18n";
import type { MediaDraft } from "../lib/tally-media";
import {
  discardDraft,
  endVoice,
  maxRecordingSeconds,
  microphone,
  photos,
  pickPdf,
  startVoice,
  voiceDraft,
  type Audio,
  type CaptureFailure,
} from "../lib/tally-media-capture";
import { radius, typography } from "../lib/tokens";
import { LoadingIndicator } from "./LoadingIndicator";

function copy(en: string, fa: string, ps: string) {
  return getLocale() === "fa" ? fa : getLocale() === "ps" ? ps : en;
}

export function mediaFailure(reason: CaptureFailure | "play") {
  switch (reason) {
    case "update":
      return copy(
        "Update Kaata to add this attachment.",
        "برای افزودن این پیوست، کاتا را به‌روز کنید.",
        "د دې ضمیمې د زیاتولو لپاره کاټه تازه کړئ.",
      );
    case "camera":
      return copy(
        "Allow camera access to take a photo.",
        "اجازهٔ دسترسی به کمره را برای عکس گرفتن بدهید.",
        "د عکس اخیستلو لپاره کمرې ته اجازه ورکړئ.",
      );
    case "microphone":
      return copy(
        "Allow microphone access to record a voice note.",
        "اجازهٔ دسترسی به مایکروفون را برای ضبط صدا بدهید.",
        "د غږ ثبتولو لپاره مایکروفون ته اجازه ورکړئ.",
      );
    case "image":
      return copy(
        "Couldn’t add the photo. Try another image.",
        "عکس اضافه نشد. عکس دیگری را امتحان کنید.",
        "عکس زیات نشو. بل عکس وټاکئ.",
      );
    case "pdf":
      return copy(
        "Couldn’t read the PDF. Try a different file.",
        "فایل PDF خوانده نشد. فایل دیگری را امتحان کنید.",
        "د PDF فایل ونه لوستل شو. بل فایل وټاکئ.",
      );
    case "pdfSize":
      return copy(
        "Choose a PDF up to 4 MB.",
        "فایل PDF تا ۴ مگابایت را انتخاب کنید.",
        "تر ۴ مېګابایټو پورې د PDF فایل وټاکئ.",
      );
    case "voice":
      return copy(
        "Couldn’t record a voice note. Please try again.",
        "صدا ضبط نشد. دوباره کوشش کنید.",
        "غږ ثبت نشو. بیا هڅه وکړئ.",
      );
    case "play":
      return copy("Can’t play this voice note.", "این صدا پخش نمی‌شود.", "دا غږ نه غږېږي.");
  }
}

function time(seconds: number) {
  const value = Math.max(0, Math.floor(seconds || 0));
  return Math.floor(value / 60) + ":" + String(value % 60).padStart(2, "0");
}

function Action({
  icon,
  label,
  onPress,
  disabled,
  primary: isPrimary,
  tile,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  primary?: boolean;
  tile?: boolean;
}) {
  const primary = usePrimary();
  const rtl = useIsRTL();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        s.action,
        tile ? s.tile : rowDir(rtl),
        isPrimary && primary.fill,
        (pressed || disabled) && s.dim,
      ]}
    >
      <Ionicons
        name={icon}
        size={18}
        color={isPrimary ? colors.textInverted : colors.textDefault}
      />
      <Text style={[s.label, textDir(rtl), tile && s.center, isPrimary && s.inverted]}>
        {label}
      </Text>
    </Pressable>
  );
}

function Recorder({
  audio,
  onDone,
}: {
  audio: Audio;
  onDone: (uri: string | null, failed: boolean) => void;
}) {
  const rtl = useIsRTL();
  const done = useRef(false);
  const starting = useRef(true);
  const stopping = useRef(false);
  const discard = useRef(false);
  const latest = useRef(onDone);
  latest.current = onDone;
  const [ready, setReady] = useState(false);
  const finish = useCallback((uri: string | null, failed: boolean) => {
    if (done.current) return;
    done.current = true;
    if (uri && (discard.current || failed)) discardDraft(uri);
    latest.current(discard.current || failed ? null : uri, failed && !discard.current);
  }, []);

  const recorder = audio.useAudioRecorder(
    {
      ...audio.RecordingPresets.HIGH_QUALITY,
      numberOfChannels: 1,
      bitRate: 64000,
    },
    (status) => {
      if (status.isFinished || status.hasError) finish(status.url, status.hasError || !status.url);
    },
  );
  const state = audio.useAudioRecorderState(recorder, 250);

  const stop = useCallback(
    async (cancel: boolean) => {
      if (done.current || stopping.current) return;
      stopping.current = true;
      discard.current = cancel;
      setReady(false);
      if (starting.current) return;
      try {
        await recorder.stop();
        finish(recorder.uri, !recorder.uri);
      } catch {
        finish(null, true);
      }
    },
    [recorder, finish],
  );

  useEffect(() => {
    let mounted = true;
    done.current = false;
    const cancel = () => {
      void stop(true);
    };
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") void stop(starting.current);
    });
    void (async () => {
      try {
        const acquired = await startVoice(audio, cancel, true);
        if (!mounted) return;
        if (!acquired || stopping.current) {
          finish(null, false);
          return;
        }
        await recorder.prepareToRecordAsync();
        if (!mounted) return;
        if (stopping.current || AppState.currentState !== "active" || getAppLockPrivacy()) {
          finish(null, false);
          return;
        }
        // A native cap also stops the microphone when JavaScript is busy.
        recorder.record({ forDuration: maxRecordingSeconds });
        starting.current = false;
        setReady(true);
      } catch {
        if (mounted) finish(null, true);
      }
    })();
    return () => {
      mounted = false;
      done.current = true;
      subscription.remove();
      // useAudioRecorder releases the native recorder on unmount.
      endVoice(audio, cancel);
    };
  }, [audio, recorder, finish, stop]);

  return (
    <View style={[s.row, rowDir(rtl)]}>
      <Ionicons name="mic" color={colors.payStrong} size={19} />
      <Text style={s.time}>
        {time(state.durationMillis / 1000)} / {time(maxRecordingSeconds)}
      </Text>
      {!ready ? (
        <LoadingIndicator color={colors.textDefault} />
      ) : (
        <Action
          icon="stop"
          primary
          label={copy("Stop", "توقف", "ودرول")}
          onPress={() => void stop(false)}
        />
      )}
      <Action icon="close" label={t("common.cancel")} onPress={() => void stop(true)} />
    </View>
  );
}

function VoicePreview({ uri }: { uri: string }) {
  const rtl = useIsRTL();
  const current = useRef<(() => void) | undefined>(undefined);
  const [status, setStatus] = useState<import("expo-audio").AudioStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const toggle = useRef<(() => Promise<void>) | undefined>(undefined);

  useFocusEffect(
    useCallback(() => {
      const subscription = AppState.addEventListener("change", (state) => {
        if (state !== "active") current.current?.();
      });
      return () => {
        subscription.remove();
        current.current?.();
      };
    }, [uri]),
  );

  async function play() {
    if (toggle.current) {
      await toggle.current();
      return;
    }
    if (current.current) return;
    setFailed(false);
    setLoading(true);
    let audio: Audio | undefined;
    let player: import("expo-audio").AudioPlayer | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let subscription: { remove(): void } | undefined;
    const stop = () => {
      if (current.current !== stop) return;
      current.current = undefined;
      toggle.current = undefined;
      clearTimeout(timeout);
      subscription?.remove();
      player?.remove();
      if (audio) endVoice(audio, stop);
      setLoading(false);
      setStatus(null);
    };
    current.current = stop;
    try {
      if (!requireOptionalNativeModule("ExpoAudio")) throw new Error("audio unavailable");
      audio = await import("expo-audio");
      if (current.current !== stop || !(await startVoice(audio, stop, false))) return;
      player = audio.createAudioPlayer({ uri }, { updateInterval: 250 });
      timeout = setTimeout(() => {
        if (current.current !== stop) return;
        stop();
        setFailed(true);
      }, 12000);
      subscription = player.addListener("playbackStatusUpdate", (next) => {
        if (current.current !== stop) return;
        if (next.error || next.didJustFinish) {
          stop();
          setFailed(!!next.error);
          return;
        }
        if (next.isLoaded) clearTimeout(timeout);
        setLoading(!next.isLoaded);
        setStatus(next);
      });
      // Release audio focus while paused, including the chime suppression.
      toggle.current = async () => {
        if (!player || !audio || current.current !== stop) return;
        try {
          if (player.playing) {
            player.pause();
            endVoice(audio, stop);
          } else if (await startVoice(audio, stop, false)) player.play();
        } catch {
          if (current.current === stop) {
            stop();
            setFailed(true);
          }
        }
      };
      player.play();
    } catch {
      if (current.current === stop) {
        stop();
        setFailed(true);
      }
    }
  }
  const label = status?.playing
    ? copy("Pause", "مکث", "ځنډول")
    : copy("Play voice note", "پخش صدا", "غږ واورئ");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => void play()}
      style={[s.audio, rowDir(rtl)]}
    >
      {loading ? (
        <LoadingIndicator color={colors.textDefault} />
      ) : (
        <Ionicons name={status?.playing ? "pause" : "play"} color={colors.textDefault} size={19} />
      )}
      {status?.duration ? (
        <Text style={s.time}>
          {time(status.currentTime)} / {time(status.duration)}
        </Text>
      ) : (
        <Text style={[s.label, textDir(rtl), failed && s.error]}>
          {failed ? mediaFailure("play") : label}
        </Text>
      )}
    </Pressable>
  );
}

// The native ScrollView pinch controls are iOS-only. Receipts often need
// magnification on both platforms, including inside an Android modal window.
function ReceiptImage({ uri, label }: { uri: string; label: string }) {
  const frame = useSharedValue({ width: 0, height: 0 });
  const pose = useSharedValue({ x: 0, y: 0, scale: 1 });
  const origin = useSharedValue({ x: 0, y: 0, scale: 1, fx: 0, fy: 0 });
  const style = useAnimatedStyle(() => ({
    transform: [
      { translateX: pose.value.x },
      { translateY: pose.value.y },
      { scale: pose.value.scale },
    ],
  }));
  function update(x: number, y: number, scale: number) {
    "worklet";
    const dx = (frame.value.width * (scale - 1)) / 2;
    const dy = (frame.value.height * (scale - 1)) / 2;
    pose.value = { x: Math.max(-dx, Math.min(dx, x)), y: Math.max(-dy, Math.min(dy, y)), scale };
  }
  const pinch = Gesture.Pinch()
    .onStart((e) => {
      "worklet";
      origin.value = { ...pose.value, fx: e.focalX, fy: e.focalY };
    })
    .onUpdate((e) => {
      "worklet";
      const { scale, x, y, fx, fy } = origin.value;
      const zoom = Math.max(1, Math.min(5, scale * e.scale));
      const cx = frame.value.width / 2,
        cy = frame.value.height / 2;
      update(
        e.focalX - cx - ((fx - cx - x) * zoom) / scale,
        e.focalY - cy - ((fy - cy - y) * zoom) / scale,
        zoom,
      );
    });
  const pan = Gesture.Pan()
    .maxPointers(1)
    .onChange((e) => {
      "worklet";
      if (e.numberOfPointers !== 1) return;
      const { scale, x, y } = pose.value;
      update(x + e.changeX, y + e.changeY, scale);
    });
  const tap = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd((e, success) => {
      "worklet";
      if (!success) return;
      const zoom = pose.value.scale > 1 ? 1 : 3;
      update(
        (frame.value.width / 2 - e.x) * (zoom - 1),
        (frame.value.height / 2 - e.y) * (zoom - 1),
        zoom,
      );
    });
  return (
    <GestureHandlerRootView style={s.canvas}>
      <GestureDetector gesture={Gesture.Simultaneous(pinch, pan, tap)}>
        <View
          style={s.canvas}
          onLayout={({ nativeEvent: { layout } }) => {
            frame.value = { width: layout.width, height: layout.height };
          }}
        >
          <Animated.Image
            source={{ uri }}
            accessibilityLabel={label}
            resizeMode="contain"
            style={[s.full, style]}
          />
        </View>
      </GestureDetector>
    </GestureHandlerRootView>
  );
}

export function PhotoPreview({ uri }: { uri: string }) {
  const rtl = useIsRTL();
  const [open, setOpen] = useState(false);
  const label = copy("View photo", "دیدن عکس", "عکس وګورئ");
  useFocusEffect(
    useCallback(() => {
      const subscription = AppState.addEventListener("change", (state) => {
        if (state !== "active") setOpen(false);
      });
      return () => {
        subscription.remove();
        setOpen(false);
      };
    }, [uri]),
  );
  return (
    <>
      <Pressable
        accessibilityRole="imagebutton"
        accessibilityLabel={label}
        onPress={() => {
          Keyboard.dismiss();
          setOpen(true);
        }}
      >
        <Image source={{ uri }} style={s.thumbnail} />
      </Pressable>
      {open && (
        <Modal
          animationType="fade"
          supportedOrientations={["portrait"]}
          onRequestClose={() => setOpen(false)}
        >
          <SafeAreaView style={s.viewer}>
            <View style={rowDir(rtl)}>
              <Action icon="close" label={t("common.close")} onPress={() => setOpen(false)} />
            </View>
            <ReceiptImage uri={uri} label={label} />
          </SafeAreaView>
        </Modal>
      )}
    </>
  );
}

// Open only on an explicit tap. Hand a read-only cache URI to the device's
// PDF reader or system chooser, never the authenticated attachment URL.
function PdfPreview({ uri }: { uri: string }) {
  const rtl = useIsRTL();
  const active = useRef(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useFocusEffect(
    useCallback(() => {
      active.current = true;
      return () => {
        active.current = false;
      };
    }, []),
  );
  const canOpen = () =>
    active.current && !getAppLockPrivacy() && AppState.currentState === "active";
  async function open() {
    if (busy || !canOpen()) return;
    Keyboard.dismiss();
    setBusy(true);
    setFailed(false);
    try {
      if (Platform.OS === "android" && requireOptionalNativeModule("ExpoIntentLauncher")) {
        const { startActivityAsync } = await import("expo-intent-launcher");
        if (!canOpen()) return;
        try {
          await startActivityAsync("android.intent.action.VIEW", {
            type: "application/pdf",
            data: new File(uri).contentUri,
            flags: 1, // FLAG_GRANT_READ_URI_PERMISSION
          });
          return;
        } catch {
          // Devices without a PDF reader can still save a copy.
        }
      }
      const { shareAsync } = await import("expo-sharing");
      if (canOpen()) await shareAsync(uri, { mimeType: "application/pdf", UTI: "com.adobe.pdf" });
    } catch {
      if (active.current) setFailed(true);
    } finally {
      if (active.current) setBusy(false);
    }
  }
  const label = failed
    ? copy("Retry opening PDF", "باز کردن دوبارهٔ PDF", "PDF بیا پرانیزئ")
    : copy("Open PDF", "باز کردن PDF", "PDF پرانیزئ");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={busy}
      onPress={() => void open()}
      style={[s.audio, rowDir(rtl)]}
    >
      {busy ? (
        <LoadingIndicator color={colors.textDefault} />
      ) : (
        <Ionicons name="document-text-outline" color={colors.textDefault} size={19} />
      )}
      <Text style={[s.label, textDir(rtl), failed && s.error]}>{label}</Text>
    </Pressable>
  );
}

export function TallyMediaPreview({
  media,
  onRemove,
}: {
  media: MediaDraft;
  onRemove?: () => void;
}) {
  const rtl = useIsRTL();
  return (
    <View style={[s.preview, rowDir(rtl)]}>
      {media.kind === "pdf" ? (
        <PdfPreview uri={media.uri} />
      ) : media.kind === "voice" ? (
        <VoicePreview uri={media.uri} />
      ) : (
        <PhotoPreview uri={media.uri} />
      )}
      {onRemove && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("common.remove")}
          onPress={onRemove}
          style={s.remove}
          hitSlop={6}
        >
          <Ionicons name="close-circle" size={21} color={colors.textDefault} />
        </Pressable>
      )}
    </View>
  );
}

type PickerProps = {
  drafts: MediaDraft[];
  onChange: (drafts: MediaDraft[]) => void;
  onBusyChange: (busy: boolean) => void;
  disabled?: boolean;
  imageCount?: number;
  voiceCount?: number;
  allowPdf?: boolean;
  billBook?: boolean;
  shared?: boolean;
};

type FileSource = "camera" | "library" | "pdf";

// A system picker can trigger app lock, which unmounts protected sheet
// contents. Keep the request with the draft owner, outside that sheet.
export function useMediaFilePicker(
  props: Pick<PickerProps, "drafts" | "onChange" | "onBusyChange">,
  key?: string,
  imageSize?: number,
) {
  const latest = useRef({ props, key });
  latest.current = { props, key };
  const pending = useRef<symbol | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<CaptureFailure | null>(null);
  useFocusEffect(
    useCallback(() => {
      setError(null);
      return () => {
        if (!pending.current) return;
        pending.current = null;
        setBusy(false);
        if (latest.current.key === key) latest.current.props.onBusyChange(false);
      };
    }, [key]),
  );

  async function select(kind: FileSource, remaining: number) {
    if (pending.current) return;
    const request = Symbol();
    pending.current = request;
    const current = () => pending.current === request && latest.current.key === key;
    setBusy(true);
    props.onBusyChange(true);
    setError(null);
    try {
      const result =
        kind === "pdf"
          ? await pickPdf(current)
          : await photos(kind === "camera", remaining, current, imageSize);
      if (typeof result === "string") {
        if (current()) setError(result);
      } else if (!current()) {
        result.forEach((draft) => discardDraft(draft.uri));
      } else if (result.length) {
        const owner = latest.current.props;
        owner.onChange([...owner.drafts, ...result]);
      }
    } catch {
      if (current()) setError(kind === "pdf" ? "pdf" : "image");
    } finally {
      if (current()) {
        pending.current = null;
        setBusy(false);
        latest.current.props.onBusyChange(false);
      }
    }
  }
  return { select, busy, error, setError };
}

type FilePicker = ReturnType<typeof useMediaFilePicker>;

export function TallyMediaPicker(props: PickerProps & { filePicker?: FilePicker }) {
  return props.filePicker ? (
    <MediaControls {...props} filePicker={props.filePicker} />
  ) : (
    <InlinePicker {...props} />
  );
}

function InlinePicker(props: PickerProps) {
  const filePicker = useMediaFilePicker(props);
  return <MediaControls {...props} filePicker={filePicker} />;
}

function MediaControls(props: PickerProps & { filePicker: FilePicker }) {
  const pro = usePro();
  const router = useRouter();
  const { drafts, disabled, imageCount = 0, voiceCount = 0, allowPdf = true, shared } = props;
  const rtl = useIsRTL();
  const latest = useRef(props);
  latest.current = props;
  const [recording, setRecording] = useState<Audio | null>(null);
  const { filePicker } = props;
  const { error, setError } = filePicker;
  const [voiceBusy, setBusy] = useState(false);
  const busy = voiceBusy || filePicker.busy;
  const running = useRef(false);
  const generation = useRef(0);
  const remaining = 4 - imageCount - drafts.filter((draft) => draft.kind === "image").length;
  const voice = voiceCount > 0 || drafts.some((draft) => draft.kind === "voice");
  const canPickPdf = allowPdf && !drafts.some((draft) => draft.kind === "pdf");

  const done = useCallback(() => {
    setRecording(null);
    if (!running.current) return;
    running.current = false;
    setBusy(false);
    latest.current.onBusyChange(false);
  }, []);
  useFocusEffect(
    useCallback(
      () => () => {
        generation.current++;
        done();
      },
      [done],
    ),
  );

  async function add(kind: FileSource | "voice") {
    const available = kind === "pdf" ? canPickPdf : kind === "voice" ? !voice : remaining > 0;
    if (!pro.active || busy || running.current || disabled || !available) return;
    Keyboard.dismiss();
    if (kind !== "voice") return filePicker.select(kind, remaining);
    // Microphone ownership stays with the visible controls.
    const id = ++generation.current;
    const current = () => generation.current === id;
    running.current = true;
    setBusy(true);
    props.onBusyChange(true);
    setError(null);
    let started = false;
    try {
      const result = await microphone();
      if (!current()) return;
      if (typeof result === "string") setError(result);
      else {
        started = true;
        setRecording(result);
      }
    } catch {
      if (current()) setError("voice");
    } finally {
      if (!started && current()) done();
    }
  }

  function recorded(uri: string | null, failed: boolean) {
    try {
      if (failed) setError("voice");
      else if (uri) props.onChange([...drafts, voiceDraft(uri)]);
    } catch {
      if (uri) discardDraft(uri);
      setError("voice");
    } finally {
      done();
    }
  }

  return (
    <View style={s.group}>
      {recording ? (
        <Recorder audio={recording} onDone={recorded} />
      ) : !pro.active ? (
        !pro.ready ? (
          <LoadingIndicator color={colors.gold} />
        ) : (
          <GoldFeatureButton
            icon="attach"
            label={proCopy().attach}
            disabled={disabled || busy}
            onPress={() => router.push("/pro")}
          />
        )
      ) : (
        <View style={[s.row, rowDir(rtl), s.tiles]}>
          {remaining > 0 && (
            <>
              <Action
                tile
                icon="camera-outline"
                label={copy("Camera", "کمره", "کمره")}
                onPress={() => void add("camera")}
                disabled={disabled || busy}
              />
              <Action
                tile
                icon="images-outline"
                label={copy("Photos", "عکس‌ها", "عکسونه")}
                onPress={() => void add("library")}
                disabled={disabled || busy}
              />
            </>
          )}
          {canPickPdf && (
            <Action
              tile
              icon="document-text-outline"
              label="PDF"
              onPress={() => void add("pdf")}
              disabled={disabled || busy}
            />
          )}
          {!voice && (
            <Action
              tile
              icon="mic-outline"
              label={copy("Audio", "صدا", "غږ")}
              onPress={() => void add("voice")}
              disabled={disabled || busy}
            />
          )}
        </View>
      )}
      {busy && !recording && <LoadingIndicator color={colors.textDefault} />}
      {error && (
        <View style={[s.row, rowDir(rtl)]}>
          <Text accessibilityRole="alert" style={[s.error, textDir(rtl)]}>
            {mediaFailure(error)}
          </Text>
          {(error === "camera" || error === "microphone") && (
            <Action
              icon="settings-outline"
              label={t("settings.appLock.openSettings")}
              onPress={() => void Linking.openSettings().catch(() => {})}
            />
          )}
        </View>
      )}
      {drafts.length > 0 && (
        <View style={[s.row, rowDir(rtl)]}>
          {drafts.map((media) => (
            <TallyMediaPreview
              key={media.id}
              media={media}
              onRemove={
                disabled || busy
                  ? undefined
                  : () => {
                      props.onChange(drafts.filter((draft) => draft.id !== media.id));
                      discardDraft(media.uri);
                      setError(null);
                    }
              }
            />
          ))}
        </View>
      )}
      {drafts.length > 0 && (
        <Text style={[s.hint, textDir(rtl)]}>
          {shared
            ? copy(
                "The other party can see these attachments.",
                "طرف مقابل این ضمیمه‌ها را می‌بیند.",
                "بل لوری دا ضمیمې لیدلی شي.",
              ) + " "
            : ""}
          {props.billBook
            ? copy(
                "Only people with access to this bill book can see these files. Shared receipts exclude them.",
                "تنها کسانی که به این کتاب بیل دسترسی دارند، فایل‌ها را می‌بینند. این فایل‌ها با رسید فرستاده نمی‌شوند.",
                "یوازې د بل کتاب ته لاسرسی لرونکي کسان دا فایلونه لیدلی شي. دا فایلونه له رسید سره نه لېږل کېږي.",
              )
            : drafts.some((draft) => draft.kind !== "pdf")
              ? t("share.media.audience")
              : copy(
                  "PDFs stay in the tally and are excluded from bill links.",
                  "فایل‌های PDF در ثبت می‌مانند و در لینک بیل شامل نمی‌شوند.",
                  "د PDF فایلونه په ثبت کې پاتې کېږي او د بل په لینک کې نه شاملېږي.",
                )}
        </Text>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  group: { gap: 8 },
  row: { flexWrap: "wrap", alignItems: "center", gap: 8 },
  tiles: { alignItems: "stretch" },
  tile: {
    flex: 1,
    minWidth: 60,
    gap: 4,
    borderRadius: radius.md,
    paddingHorizontal: 4,
    paddingVertical: 8,
  },
  center: { textAlign: "center" },
  action: {
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: colors.bgMuted,
  },
  dim: { opacity: 0.5 },
  inverted: { color: colors.textInverted },
  label: { ...typography.bodySm, color: colors.textDefault, flexShrink: 1 },
  hint: { ...typography.hint, color: colors.textSubtle },
  error: { ...typography.bodySm, color: colors.payStrong, flexShrink: 1 },
  time: { ...typography.numMeta, color: colors.textDefault, writingDirection: "ltr" },
  preview: {
    maxWidth: "100%",
    alignItems: "center",
    borderRadius: radius.md,
    backgroundColor: colors.bgMuted,
  },
  remove: { width: 36, minHeight: 44, alignItems: "center", justifyContent: "center" },
  audio: { minHeight: 56, alignItems: "center", gap: 8, paddingHorizontal: 12, flexShrink: 1 },
  thumbnail: { width: 64, height: 64, borderRadius: radius.md, backgroundColor: colors.bgSubtle },
  viewer: { flex: 1, backgroundColor: colors.bgInverted, paddingHorizontal: 12, paddingTop: 12 },
  canvas: { flex: 1, overflow: "hidden" },
  full: { width: "100%", height: "100%" },
});
