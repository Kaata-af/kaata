import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type PropsWithChildren,
} from "react";
import { View, type LayoutChangeEvent } from "react-native";
import { entryEditorStyles } from "../lib/entry-editor-styles";
import { Button } from "./Button";

export type EntrySaveAction = {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
};

export function EntrySaveBar({
  action,
  children,
  onLayout,
}: PropsWithChildren<{ action?: EntrySaveAction; onLayout?: (event: LayoutChangeEvent) => void }>) {
  return (
    <View style={entryEditorStyles.saveBar} onLayout={onLayout}>
      {children}
      {action && <Button {...action} fullWidth />}
    </View>
  );
}

type CalculatorSave = {
  label: string;
  loading?: boolean;
  request: (stillCurrent: () => boolean) => void;
};
const SaveContext = createContext<CalculatorSave | null>(null);

export function EntrySaveScope({
  action,
  children,
}: PropsWithChildren<{ action?: EntrySaveAction }>) {
  const [pending, setPending] = useState<(() => boolean) | null>(null);
  const latest = useRef(action);
  latest.current = action;
  useEffect(() => {
    if (!pending) return;
    // The field requests this only after its committed value has rendered.
    // Give the native calculator one frame to dismiss before running Save.
    const frame = requestAnimationFrame(() => {
      setPending(null);
      const current = latest.current;
      if (current && !current.disabled && !current.loading && pending()) current.onPress();
    });
    return () => cancelAnimationFrame(frame);
  }, [pending]);
  return (
    <SaveContext.Provider
      value={
        action
          ? {
              label: action.label,
              loading: action.loading,
              request: (stillCurrent) => setPending(() => stillCurrent),
            }
          : null
      }
    >
      {children}
    </SaveContext.Provider>
  );
}

export const useCalculatorSave = () => useContext(SaveContext);
