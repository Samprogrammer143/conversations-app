// The images waiting to go with the next message, in a message box: each with its name and a way to take it off.

import type { Pending } from "../lib/images";
import { Icon } from "./Icon";

export function AttachChips({ pending, remove }: { pending: Pending[]; remove: (key: string) => void }) {
  if (!pending.length) return null;
  return (
    <div className="attachments" aria-label="Attached images">
      {pending.map((p) => (
        <span className="attach-chip" key={p.key}>
          <img src={`data:${p.mediaType};base64,${p.data}`} alt="" />
          <span className="ellipsis">{p.name}</span>
          <button type="button" className="remove" aria-label={`Remove ${p.name}`} onClick={() => remove(p.key)}>
            <Icon name="x" size={10} strokeWidth={2.5} />
          </button>
        </span>
      ))}
    </div>
  );
}
