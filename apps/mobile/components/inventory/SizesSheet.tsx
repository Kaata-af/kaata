import * as Application from "expo-application";
import Constants from "expo-constants";
import { randomUUID } from "expo-crypto";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Keyboard, Platform, View } from "react-native";
import { captureCurrentSession } from "../../lib/auth";
import { editText } from "../../lib/edit-text";
import { IS_EXPO_GO } from "../../lib/expo-go";
import { t } from "../../lib/i18n";
import { inventoryCopy } from "../../lib/inventory-copy";
import type { Product } from "../../lib/inventory-model";
import { hasInventorySizes } from "../../lib/inventory-store";
import { unitSuggestions } from "../../lib/inventory-units";
import { callName } from "../../lib/member-lines";
import {
  loadMembers,
  membersFresh,
  peekMembers,
  refreshMembers,
  subscribeMembers,
} from "../../lib/members-store";
import { heldSizes, startLadder, unevenMilli } from "../../lib/size-ladder";
import { checkInventoryDevices } from "../../lib/transaction-sync";
import type { Inventory } from "../InventoryControls";
import { SheetKeyboardAvoidingView } from "../PageSheet";
import { ProtectedModal } from "../ProtectedModal";
import { ScreenHeader } from "../SettingsScreen";
import { useSheetMotionPreference } from "../SheetBackdrop";
import { SheetSurface } from "../SheetSurface";
import { queuePendingToast } from "../Toast";
import { useDraftDismissal } from "../useDraftDismissal";
import { AskOwnerStep, FirstSizeStep, type PhoneCheck } from "./FirstSizeStep";
import { p, useLocaleText, type PictureOf } from "./parts";
import { SizeSetup } from "./SizeSetup";

type Sizes = NonNullable<Product["sizes"]>;
const platforms: Record<string, string> = { android: "Android", ios: "iPhone" };
/** Expo Go's native version belongs to Expo Go. */
const thisPhone = () => ({
  platform: Platform.OS as string,
  version:
    (IS_EXPO_GO ? Constants.expoConfig?.version : Application.nativeApplicationVersion) ?? "",
});

/** Carton, tray and piece of one product. The first size of a whole kaata closes its
 *  Inventory on old phones for good, so the owner sees every phone before that. */
export function SizesSheet({
  inventory,
  product,
  pictureOf,
  close,
}: {
  inventory: Inventory;
  product: Product;
  pictureOf: PictureOf;
  close: () => void;
}) {
  const { c, rtl, locale } = useLocaleText();
  const reduced = useSheetMotionPreference();
  const vault = inventory.vaultId!;
  // Saved against the product as it was opened. If another phone changed it meanwhile,
  // that is said instead of overwriting it.
  const [base] = useState(product);
  const [first] = useState(() => startLadder(product, randomUUID, unitSuggestions[locale]));
  const [ladder, setLadder] = useState(first);
  const [step, setStep] = useState<{ sizes: Sizes } | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string>();
  const dirty = JSON.stringify(ladder) !== JSON.stringify(first);
  const { sheet, dismiss, dialog } = useDraftDismissal(dirty, saving, close);

  const members = useSyncExternalStore(subscribeMembers, peekMembers, peekMembers);
  const owner = !members || members.myRole === "owner";
  // Whether this kaata has sizes already. The owner's own phone may still have to send
  // the first one, and it is not asked twice for that.
  const [confirmed, setConfirmed] = useState<boolean>();
  const [known, setKnown] = useState(!!members);
  useEffect(() => {
    let live = true;
    void captureCurrentSession()
      .then((session) => hasInventorySizes(session, vault))
      .catch(() => false)
      .then((on) => live && setConfirmed(on));
    void loadMembers()
      .catch(() => {})
      .then(() => live && setKnown(true));
    return () => {
      live = false;
    };
  }, [vault]);
  const own = inventory.records.some((row) => row.kind === "product" && !!row.sizes);
  const on = !!product.sizes || confirmed || (owner && own);
  const reading = !product.sizes && (confirmed === undefined || !known);

  const [check, setCheck] = useState<PhoneCheck>({ state: "checking" });
  const look = useCallback(async () => {
    setCheck({ state: "checking" });
    try {
      // Somebody who has only joined on the website is not on this phone yet. The server
      // knows their name, as the members page does.
      const [phones] = await Promise.all([
        checkInventoryDevices(vault, thisPhone()),
        membersFresh(60_000) ? undefined : refreshMembers(vault, false).catch(() => {}),
      ]);
      const people = peekMembers()?.people ?? [];
      setCheck({
        state: "done",
        phones: phones.map((phone, i) => {
          const person = people.find((one) => one.id === phone.account_id);
          return {
            key: `${phone.account_id}-${i}`,
            name: person?.self
              ? t("entry.by.you")
              : person
                ? callName(person)
                : t("members.nameUnavailable"),
            platform: platforms[phone.platform.toLowerCase()] ?? phone.platform,
            version: phone.version,
            older: phone.older,
          };
        }),
      });
    } catch {
      setCheck({ state: "failed" });
    }
  }, [vault]);

  const held = useMemo(
    () => heldSizes(product, inventory.movements),
    [product, inventory.movements],
  );
  const used =
    !!product.opening_milli || inventory.movements.some((m) => m.product_id === product.id);
  /** Two fast taps come before the button has turned itself off. */
  const writing = useRef(false);
  const save = async (sizes: Sizes) => {
    if (writing.current || !inventory.canManage || !inventory.isCurrent()) return;
    Keyboard.dismiss();
    writing.current = true;
    setSaving(true);
    setProblem(undefined);
    try {
      await inventory.saveProduct({ ...base, sizes }, base);
      queuePendingToast(c.sizesSaved, "success");
      close();
    } catch (error) {
      writing.current = false;
      setSaving(false);
      setProblem(
        (error as { code?: string } | null)?.code === "changed"
          ? editText("changedSince")
          : inventoryCopy[locale].saveFailed,
      );
    }
  };
  const back = () => {
    if (saving) return;
    setProblem(undefined);
    if (step) setStep(null);
    else dismiss();
  };
  const boss = members?.people.find((person) => person.role === "owner");
  return (
    <ProtectedModal
      sheet={step && sheet === "dismissible" ? "guarded" : sheet}
      visible
      animationType={reduced ? "none" : "slide"}
      onRequestClose={back}
    >
      <SheetSurface fullScreen style={p.page}>
        <SheetKeyboardAvoidingView
          style={p.grow}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          {reading ? (
            <>
              <ScreenHeader title={c.sizes} isRTL={rtl} onBack={dismiss} />
              <View style={p.grow} />
            </>
          ) : !on && !owner ? (
            <AskOwnerStep owner={boss ? callName(boss) : editText("ownerWord")} onBack={dismiss} />
          ) : step ? (
            <FirstSizeStep
              check={check}
              saving={saving}
              problem={problem}
              onBack={back}
              onCheck={() => void look()}
              onTurnOn={() => void save(step.sizes)}
            />
          ) : (
            <SizeSetup
              product={product}
              pictureOf={pictureOf}
              ladder={ladder}
              onChange={(next) => {
                setProblem(undefined);
                setLadder(next);
              }}
              used={used}
              held={held}
              uneven={product.sizes ? undefined : unevenMilli(ladder, product, inventory.movements)}
              newId={randomUUID}
              saving={saving}
              changed={dirty}
              problem={problem}
              onBack={back}
              onSave={(sizes) => {
                if (on) return void save(sizes);
                Keyboard.dismiss();
                setStep({ sizes });
                void look();
              }}
            />
          )}
        </SheetKeyboardAvoidingView>
        {dialog}
      </SheetSurface>
    </ProtectedModal>
  );
}
