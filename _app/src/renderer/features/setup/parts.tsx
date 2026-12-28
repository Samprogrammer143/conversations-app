// What the setup's screens are made of: the title, a row, the buttons, the small print.
import { useEffect, useRef, type ReactNode } from "react";
import { Icon } from "../../components/Icon";
import { Button } from "../../components/controls";

/** Read out when a new screen comes up. */
export function Heading({ title, children }: { title: string; children?: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => ref.current?.focus({ preventScroll: true }), [title]);
  return (
    <>
      <h1 ref={ref} tabIndex={-1}>{title}</h1>
      {children && <p className="lede">{children}</p>}
    </>
  );
}

export function Row({ icon, title, detail, onClick, children }: { icon: string; title: string; detail?: ReactNode; onClick?: () => void; children?: ReactNode }) {
  const inner = (
    <>
      <Icon name={icon} className="plain" />
      <div className="text">
        <div className="t1">{title}</div>
        {detail && <div className="t2">{detail}</div>}
      </div>
      {onClick ? <Icon name="chevron-right" className="go" /> : children}
    </>
  );
  return onClick ? (
    <button type="button" className="check-row with-action pick" onClick={onClick}>
      {inner}
    </button>
  ) : (
    <div className="check-row with-action">{inner}</div>
  );
}

export function GuideActions({ children, back }: { children?: ReactNode; back?: () => void }) {
  return (
    <div className="row-actions">
      {children}
      {back && (
        <Button kind="plain" onClick={back}>
          Back
        </Button>
      )}
    </div>
  );
}

export const Foot = ({ children }: { children: ReactNode }) => <div className="foot">{children}</div>;
export const Problem = ({ text }: { text: string | null | undefined }) => (text ? <p className="ws-error" role="alert">{text}</p> : null);

/** The four words both PCs show. */
export const Words = ({ code }: { code: string }) => (
  <div className="four-words" aria-label={`The words: ${code}`}>
    {code.split(" ").map((w, i) => (
      <span key={i}>{w}</span>
    ))}
  </div>
);
