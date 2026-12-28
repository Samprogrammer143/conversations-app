// "Finish setting up" in the sidebar (Figma S8): what's left, what doesn't work without it, and a way
// into each. Put away with x; Settings > Accounts opens the setup again.
import type { GuideState } from "../../../shared/guide";
import { Icon } from "../../components/Icon";
import { IconButton } from "../../components/controls";
import { api } from "../../lib/api";
import { STEPS, stepsOf } from "./steps";
import { useGuide } from "./use";

export const showsCard = (g: GuideState | null): g is GuideState => !!g && g.begun && !g.away && g.accepted && stepsOf(g).some((s) => s.state !== "done");

export function SetupCard() {
  const g = useGuide();
  if (!showsCard(g)) return null;
  const list = stepsOf(g);
  return (
    <section className="setup-card" aria-label="Finish setting up">
      <div className="head">
        <span className="title">Finish setting up</span>
        <span className="count">{`${list.filter((s) => s.state === "done").length} of ${list.length}`}</span>
        <IconButton icon="x" size={12} label="Put this away" onClick={() => void api.guide.putAway()} />
      </div>
      {list.map(({ id, state }) =>
        state === "done" ? (
          <div key={id} className="step done">
            <Icon name="circle-check" size={14} label="Done" />
            <span>{STEPS[id]!.label(g)}</span>
          </div>
        ) : (
          <button key={id} type="button" className="step" onClick={() => void api.guide.open(id)}>
            <Icon name="circle-dashed" size={14} />
            <span>
              {STEPS[id]!.label(g)}
              <small>{STEPS[id]!.without(g)}</small>
            </span>
            <Icon name="chevron-right" size={12} />
          </button>
        ),
      )}
    </section>
  );
}
