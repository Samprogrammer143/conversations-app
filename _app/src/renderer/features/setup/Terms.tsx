// The licence and the plans' terms: accepted once, before anything of yours goes up.
import { Fragment } from "react";
import { api } from "../../lib/api";

export type Company = "Anthropic" | "OpenAI" | "Google";
const LICENCE_URL = "https://github.com/Samprogrammer143/conversations-app/blob/main/LICENSE";
/** Each company's own terms, for whoever's program is here. */
export const TERMS: Record<Company, { name: string; url: string }> = {
  Anthropic: { name: "Claude", url: "https://www.anthropic.com/legal" },
  OpenAI: { name: "ChatGPT", url: "https://openai.com/policies/" },
  Google: { name: "Gemini", url: "https://policies.google.com/terms" },
};
/** A link in the welcome text, opened in the browser. */
const openLink = (url: string) => (e: React.MouseEvent) => {
  e.preventDefault();
  e.stopPropagation();
  void api.app.openExternal(url);
};

export function Terms({ here, accepted, onChange }: { here: Company[]; accepted: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="terms">
      <input type="checkbox" checked={accepted} onChange={(e) => onChange(e.target.checked)} />
      <span>
        I accept the{" "}
        <a href={LICENCE_URL} onClick={openLink(LICENCE_URL)}>
          licence
        </a>{" "}
        and the{" "}
        terms of the plans I use
        {here.length > 0 && " ("}
        {here.map((company, i) => (
          <Fragment key={company}>
            {i > 0 && ", "}
            <a href={TERMS[company].url} onClick={openLink(TERMS[company].url)}>
              {TERMS[company].name}
            </a>
          </Fragment>
        ))}
        {here.length > 0 && ")"}
      </span>
    </label>
  );
}
