import { afterEach, expect, it } from "vitest";
import { $, createAppHarness } from "./fixtures/app-harness.js";
const app = createAppHarness();
afterEach(() => app.teardown());
it("select", () => {
  app.mount({ "src/app/index.html": `<main><select id="s"><template pp-for="o in list"><option key="{o}" value="{o}">{o}</option></template></select><script>const [list] = pp.state(["a", "b", "c"]);</script></main>` });
  expect($<HTMLSelectElement>("#s").value).toBe("a");
});
