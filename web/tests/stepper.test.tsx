import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Stepper } from "../components/Stepper";
import { DEMO_TAGS } from "../lib/demo";

describe("Stepper component", () => {
  it("renders only - / + buttons and no free-typed input", () => {
    const spec = DEMO_TAGS.find((t) => t.name === "CHWS_SETPOINT")!;
    const html = renderToStaticMarkup(<Stepper spec={spec} value={0} steps={-2} locked={false} onSteps={() => {}} />);
    expect(html).not.toMatch(/<input|<textarea|contenteditable/i);
    expect((html.match(/<button/g) ?? []).length).toBe(2);
    expect(html).toMatch(/→ (<!-- -->)?-1/);
    expect(html).toContain('data-risk="R2"');
  });
});
