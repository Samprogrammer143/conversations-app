// The guided setup in the welcome's window (Figma S1 to S6): what brings you here, then its steps.
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { GuideState, GuideStepId, GuideWhy } from "../../../shared/guide";
import { AppMark } from "../../components/AppMark";
import { Button, IconButton } from "../../components/controls";
import { api } from "../../lib/api";
import { pcWord } from "../../lib/platform";
import { useFittedWindow } from "../FirstRun";
import { Foot, GuideActions, Heading, Row } from "./parts";
import { after, openAt, STEPS, stepsOf } from "./steps";

function Frame({ step, close, children }: { step?: string; close: string; children: ReactNode }) {
  const win = useFittedWindow(null);
  return (
    <div className="welcome-window first-run guide">
      <div className="welcome-drag drag" />
      {step && <div className="step-count">{step}</div>}
      <div ref={win} className="fitted">
        <IconButton icon="x" label={close} className="close" onClick={() => window.close()} />
        <div className="welcome-icon">
          <AppMark size={72} />
        </div>
        {children}
      </div>
    </div>
  );
}

/** "What brings you here?" (S1). */
export function WhatBringsYou({ skip, chosen }: { skip: () => void; chosen?: () => void }) {
  const go = (why: GuideWhy) => () => void api.guide.begin(why).then(chosen);
  return (
    <Frame close="Close Pigeon">
      <Heading title="Welcome to Pigeon">What brings you here?</Heading>
      <div className="checklist">
        <Row icon="sparkle" title="I’m new to Pigeon" detail="Sign in to Claude, ChatGPT or Gemini and start chatting." onClick={go("new")} />
        <Row icon="monitor" title={`I already use it on another ${pcWord()}`} detail="Brings your chats, projects and keys to this one." onClick={go("another")} />
        <Row icon="users" title="Someone invited me" detail="Join a workspace you share with other people." onClick={go("invited")} />
      </div>
      <GuideActions>
        <Button kind="plain" onClick={skip}>
          Skip setup
        </Button>
      </GuideActions>
      <Foot>You can do any of this later, in Settings.</Foot>
    </Frame>
  );
}

/** The steps, one at a time. `finish`: after the last one. `restart`: back to "What brings you here?" (while that's still open). */
export function GuideSteps({ state, finish, restart }: { state: GuideState; finish: () => void; restart?: () => void }) {
  const [at, setAt] = useState<GuideStepId | null>(() => openAt(state));
  // Opened at another step meanwhile (the card in the sidebar, Settings).
  const was = useRef(state.at);
  useEffect(() => {
    if (state.at && state.at !== was.current) setAt(state.at);
    was.current = state.at;
  }, [state.at]);
  const go = (id: GuideStepId) => {
    was.current = id;
    setAt(id);
    void api.guide.show(id);
  };
  const list = stepsOf(state);
  const id = at ?? openAt(state);
  const view = id && STEPS[id];
  // (Nothing there to do on this PC.)
  useEffect(() => {
    if (!view) finish();
  }, [!view]);
  if (!id || !view) return null;
  const next = after(state, id);
  const i = list.findIndex((s) => s.id === id);
  const onward = () => (next ? go(next) : finish());
  const before = i > 0 ? list[i - 1].id : null;
  return (
    <Frame step={i >= 0 ? `Step ${i + 1} of ${list.length}` : undefined} close={state.accepted ? "Close" : "Close Pigeon"}>
      <view.Screen
        key={id}
        state={state}
        next={onward}
        skip={() => {
          void api.guide.mark(id, "skipped");
          onward();
        }}
        back={before ? () => go(before) : restart}
        nextLabel={next ? `Next: ${STEPS[next]!.short}` : "Done"}
      />
    </Frame>
  );
}
