// The + of a message box: take a photo, or choose some.
import { useEffect, useState } from "react";
import { setSheet, type Source } from "../photos";
import { Cell, Group, Sheet } from "./kit";

export function PhotoSheet() {
  const [asked, setAsked] = useState<((a: Source | null) => void) | null>(null);
  useEffect(() => {
    setSheet((answer) => setAsked(() => answer));
    return () => setSheet(null);
  }, []);
  if (!asked) return null;
  const say = (a: Source | null) => {
    asked(a);
    setAsked(null);
  };
  return (
    <Sheet label="Add photos" onClose={() => say(null)}>
      <Group>
        <Cell icon="camera" title="Take a photo" onClick={() => say("camera")} />
        <Cell icon="image" title="Choose photos" onClick={() => say("gallery")} />
      </Group>
    </Sheet>
  );
}
