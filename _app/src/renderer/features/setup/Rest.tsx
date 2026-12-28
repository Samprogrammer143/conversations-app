// The setup's last step on a PC that joins: servers, skills, commands and Claude's memory (Figma S4c,
// S4d), with the key files of the projects that come at the same time.
import type { RestRow } from "../../lib/rest-rows";
import { api } from "../../lib/api";
import { plural } from "../../lib/format";
import { SetupRest } from "../SetupRest";
import { useFollow } from "./Projects";
import type { StepProps } from "./steps";

export function RestStep({ next, skip }: StepProps) {
  const view = useFollow();
  const k = view?.keyFiles;
  const more: RestRow[] = k?.files ? [{ key: "key-files", icon: "lock", title: `${plural(k.files, "private file")} (.env)`, detail: `Locked, for ${k.projects.slice(0, 3).join(", ")}${k.projects.length > 3 ? ` and ${k.projects.length - 3} more` : ""}` }] : [];
  return (
    <SetupRest
      waits
      more={more}
      onClose={null}
      onDone={({ later }) => {
        if (later) return skip();
        void api.guide.mark("rest", "done");
        next();
      }}
    />
  );
}
