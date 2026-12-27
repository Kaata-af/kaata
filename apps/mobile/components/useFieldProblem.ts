import { useRef, useState, type ComponentRef } from "react";
import type { ScrollViewInstance, TextInputInstance, View } from "react-native";

/** Measure inside the scroll content, including fields nested in a party or item. */
export function useFieldProblem(error: string, setError: (message: string) => void) {
  const scroll = useRef<ScrollViewInstance>(null);
  const fields = useRef(new Map<string, TextInputInstance | ComponentRef<typeof View>>());
  const [problem, setProblem] = useState<{ key: string; message: string } | null>(null);
  function mark(key: string, message: string) {
    setProblem({ key, message });
    setError(message);
    const view = scroll.current;
    const content = view?.getInnerViewRef();
    if (!view || !content) return;
    fields.current.get(key)?.measureLayout(content, (_, y) => {
      if (view === scroll.current) view.scrollTo({ y: Math.max(0, y - 64), animated: false });
    });
  }
  function anchor(key: string) {
    return (node: TextInputInstance | ComponentRef<typeof View> | null) => {
      if (node) fields.current.set(key, node);
      else fields.current.delete(key);
    };
  }
  function field(key: string) {
    return { ref: anchor(key), error: problem?.key === key && error === problem.message ? error : undefined };
  }
  return { scroll, mark, anchor, field };
}
