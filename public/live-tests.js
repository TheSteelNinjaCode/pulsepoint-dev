// Live tests for the file-routed app in src/ (served into public/index.html by
// settings/app-router.ts). Loaded as a classic <script> in <head> so the
// capture hooks exist before the runtime boots, and so they survive SPA
// navigation (which swaps only <body>).
//
// Two modes, reported in #pp-live-tests at the top of the main-layout:
//   - Route: the tests of the route on screen, run in place on load and after
//     every navigation you make. Never navigates.
//   - All routes ("Run all routes" button): visits every route, runs its
//     tests, then the cross-route navigation tests, and returns.
(() => {
  const captured = { console: [], failedLoads: [], braceRequests: [], rawUrlAttrs: [] };
  const BRACE = /[{}]|%7B|%7D/i;

  for (const level of ["warn", "error"]) {
    const orig = console[level].bind(console);
    console[level] = (...args) => {
      captured.console.push(`${level}: ${args.map((a) => (a instanceof Error ? a.message : String(a))).join(" ")}`);
      orig(...args);
    };
  }
  window.addEventListener(
    "error",
    (e) => {
      const t = e.target;
      if (t && t !== window && (t.src || t.href)) captured.failedLoads.push(`${t.tagName} ${t.currentSrc || t.src || t.href}`);
      else captured.console.push(`uncaught: ${e.message}`);
    },
    true,
  );
  window.addEventListener("unhandledrejection", (e) => captured.console.push(`unhandled rejection: ${e.reason}`));
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) if (BRACE.test(e.name)) captured.braceRequests.push(`${e.initiatorType} ${e.name}`);
  }).observe({ type: "resource", buffered: true });

  // The browser's own srcset/src warnings ("Failed parsing 'srcset' ...",
  // "Dropped srcset candidate ...") never reach console.* and cannot be read
  // from the page. Their cause can: a URL attribute holding raw `{...}` that
  // is connected to the live document, at any moment, even briefly.
  const URL_ATTRS = ["src", "srcset", "sizes", "imagesrcset", "imagesizes", "poster"];
  const URL_SELECTOR = URL_ATTRS.map((a) => `[${a}*="{"]`).join(",");
  const describe = (el, attr) => `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""} ${attr}="${el.getAttribute(attr)}"`;
  const recordRaw = (el) => {
    for (const a of URL_ATTRS) if ((el.getAttribute(a) ?? "").includes("{")) captured.rawUrlAttrs.push(describe(el, a));
  };
  new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === "attributes") {
        // Records are delivered after the synchronous mount has already
        // rewritten the value; `oldValue` is what was connected before that.
        if (!r.target.isConnected && !r.oldValue?.includes("{")) continue;
        for (const v of [r.oldValue, r.target.getAttribute(r.attributeName)]) {
          if (v?.includes("{")) captured.rawUrlAttrs.push(`${r.target.tagName.toLowerCase()}${r.target.id ? "#" + r.target.id : ""} ${r.attributeName}="${v}"`);
        }
        continue;
      }
      for (const n of r.addedNodes) {
        if (n.nodeType !== 1) continue;
        if (n.matches(URL_SELECTOR)) recordRaw(n);
        n.querySelectorAll(URL_SELECTOR).forEach(recordRaw);
      }
    }
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeOldValue: true, attributeFilter: URL_ATTRS });

  const $ = (sel) => document.querySelector(sel);
  const tick = (ms = 50) => new Promise((r) => setTimeout(r, ms));
  const attrs = (sel) => {
    const el = $(sel);
    if (!el) throw new Error(`${sel} not found`);
    return { src: el.getAttribute("src"), srcset: el.getAttribute("srcset") };
  };
  const text = (sel) => {
    const el = $(sel);
    if (!el) throw new Error(`${sel} not found`);
    return el.textContent.trim();
  };
  const texts = (sel) => [...document.querySelectorAll(sel)].map((el) => el.textContent.trim());
  const clickNth = async (sel, index = 0) => {
    const el = document.querySelectorAll(sel)[index];
    if (!el) throw new Error(`${sel}[${index}] not found`);
    el.click();
    await tick();
  };
  // A user typing: set the value, then the `input` event the browser fires.
  const typeInto = async (sel, value) => {
    const el = $(sel);
    if (!el) throw new Error(`${sel} not found`);
    el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    await tick();
  };
  const expectEqual = (actual, expected, label) => {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    if (a !== e) throw new Error(`${label}: expected ${e}, got ${a}`);
  };
  const expectEmpty = (list, label) => {
    if (list.length) throw new Error(`${label}:\n${list.join("\n")}`);
  };
  const expectPath = (path) => expectEqual(location.pathname, path, "location.pathname");

  // SPA navigation. `pp:navigation:error` falls back to a hard load, which
  // ends the run; the timeout reports a navigation that never settles.
  function navigation(path, start) {
    return new Promise((resolve, reject) => {
      // Navigation completes after two animation frames (scroll restoration),
      // and a hidden tab runs none, so a background run can only time out.
      const hidden = () => (document.visibilityState === "hidden" ? " (tab is hidden: no animation frames run)" : "");
      const timer = setTimeout(() => reject(new Error(`navigation to ${path} timed out${hidden()}`)), 5000);
      const done = () => {
        clearTimeout(timer);
        document.removeEventListener("pp:navigation:error", fail);
        setTimeout(resolve, 50);
      };
      const fail = (e) => {
        clearTimeout(timer);
        document.removeEventListener("pp:navigation:complete", done);
        reject(new Error(`navigation to ${path} failed: ${e.detail?.error}`));
      };
      document.addEventListener("pp:navigation:complete", done, { once: true });
      document.addEventListener("pp:navigation:error", fail, { once: true });
      start();
    });
  }
  // Always a real navigation, even to the current URL: route tests expect a
  // freshly mounted page.
  const visit = (path) => navigation(path, () => pp.redirect(path));

  // Holds on every route; the first check of every route run.
  function expectHealthyPage() {
    expectEqual(document.querySelectorAll("[pp-props],[pp-loop-scope],[pp-lazy]").length, 0, "private metadata");
    // The route's elements, by depth: the root layout's and the page's at least.
    for (const tag of ["pulse-route-0", "pulse-route-1"]) {
      expectEqual($(tag) instanceof customElements.get(tag), true, tag + " is browser registered");
    }
    if (!$("#app-page")) throw new Error("route layout missing");
    if (location.pathname === "/native") {
      expectEqual($("x-native-counter") instanceof customElements.get("x-native-counter"), true, "native counter");
    }
    const raw = [...document.querySelectorAll("[src],[srcset],[href],[poster]")].flatMap((el) =>
      ["src", "srcset", "href", "poster"]
        .filter((a) => /\{[^}]*\}/.test(el.getAttribute(a) ?? ""))
        .map((a) => `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""} ${a}="${el.getAttribute(a)}"`),
    );
    expectEmpty(raw, "raw attributes");
  }

  // ---- Route tests ----------------------------------------------------------
  // Each entry belongs to one route of src/app and runs on a freshly mounted
  // copy of it: on its own when that route is on screen, and as part of "Run
  // all routes". Route tests must not navigate away.
  // Add a case: add the route (and its components), then an entry here.
  // `route` is written with the folder names (`/users/[id]`); `visit` is the
  // concrete URL "Run all routes" opens for a dynamic route.
  const routes = [
    {
      route: "/",
      tests: [
        ["Counter receives props and updates its own state", async () => {
          expectEqual(text("#home-counter .counter-label"), "Clicks", "label prop (literal)");
          expectEqual(text("#home-counter .counter-value"), "3", "start prop ({3})");
          $("#home-counter .counter-inc").click();
          await tick();
          expectEqual(text("#home-counter .counter-value"), "4", "after click");
        }],
        ["a body another script changed is mounted again, its state kept", async () => {
          const before = text("#home-counter .counter-value");
          const button = $("#home-counter .counter-inc");
          $("#home-counter .counter-value").remove();
          button.click();
          await tick();
          expectEqual(text("#home-counter .counter-value"), String(Number(before) + 1), "the value, back and counted on");
          expectEqual(text("#home-counter .counter-label"), "Clicks", "label");
          const again = $("#home-counter .counter-inc");
          expectEqual(again === button, false, "the body is new");
          again.click();
          await tick();
          expectEqual(text("#home-counter .counter-value"), String(Number(before) + 2), "its handler runs");
          expectEqual($("#home-counter .counter-inc"), again, "and the plan writes the new body");
        }],
        ["fragment component (StatPair) renders inside <dl>", () => {
          expectEqual(text("#home-stats .stat-value"), "ok", "stat value");
          const pair = $("#home-stats > x-stat-pair");
          expectEqual(pair instanceof customElements.get("x-stat-pair"), true, "native multi-root component");
          expectEqual(pair.querySelectorAll("dt, dd").length, 2, "both children");
        }],
      ],
    },
    {
      route: "/edge",
      tests: [
        ["a prop changed at the top reaches the leaf, the state in between kept", async () => {
          const mounts = window.edgeMounts;
          await clickNth("#edge-chain .edge-leaf-own-inc");
          await clickNth("#edge-chain .edge-section-toggle");
          await clickNth("#edge-inc");
          await clickNth("#edge-title");
          expectEqual(text("#edge-chain .edge-leaf-value"), "21", "the leaf's prop");
          expectEqual(text("#edge-chain .edge-leaf-own"), "1", "the leaf's own state");
          expectEqual(text("#edge-chain .edge-section-toggle"), "closed", "the section's own state");
          expectEqual($("#edge-chain .edge-row").getAttribute("data-open"), "no", "a prop from the section");
          expectEqual(text("#edge-chain .edge-shell-title"), "Deep!", "the shell's prop");
          expectEqual(window.edgeMounts, mounts, "a parent render is no remount");
        }],
        ["a callback four levels down calls the newest one", async () => {
          const before = Number(text("#edge-inc"));
          await clickNth("#edge-chain .edge-leaf-bump");
          await clickNth("#edge-chain .edge-leaf-bump");
          expectEqual(Number(text("#edge-inc")), before + 10, "the page's count");
          expectEqual(text("#edge-chain .edge-leaf-value"), String((before + 10) * 10 + 1), "and back down to the leaf");
        }],
        ["many clicks in one task settle to the last value", async () => {
          const before = Number(text("#edge-inc"));
          for (let i = 0; i < 20; i++) $("#edge-inc").click();
          await tick();
          expectEqual(Number(text("#edge-inc")), before + 20, "count");
          expectEqual(text("#edge-chain .edge-leaf-value"), String((before + 20) * 10 + 1), "leaf");
        }],
        ["keyed rows move with their nested state, input and focus", async () => {
          await clickNth("#edge-cards-reset");
          await clickNth("#edge-cards .edge-box-inc", 0);
          await clickNth("#edge-cards .edge-box-inc", 2);
          await clickNth("#edge-cards .edge-box-inc", 2);
          const input = document.querySelectorAll("#edge-cards .edge-card-note")[0];
          input.focus();
          await typeInto("#edge-cards .edge-card-note", "first");
          await clickNth("#edge-cards-reverse");
          expectEqual(texts("#edge-cards .edge-card-name"), ["Cy", "Bob", "Ada"], "order");
          expectEqual(texts("#edge-cards .edge-box-n"), ["2", "0", "1"], "nested state followed its key");
          expectEqual(document.querySelectorAll("#edge-cards .edge-card-note")[2], input, "the same input, moved");
          expectEqual(input.value, "first", "its value");
          if (typeof Element.prototype.moveBefore === "function") {
            expectEqual(document.activeElement, input, "focus kept through the move");
          }
        }],
        ["removing and adding rows leaves the other rows as they were", async () => {
          await clickNth("#edge-cards-reset");
          // The reset rows have the keys they had, so they keep their counts.
          const rows = [...document.querySelectorAll("#edge-cards .edge-card")];
          const [a, , c] = texts("#edge-cards .edge-box-n").map(Number);
          await clickNth("#edge-cards .edge-box-inc", 2);
          await clickNth("#edge-cards-drop");
          expectEqual(texts("#edge-cards .edge-card-name"), ["Ada", "Cy"], "dropped");
          await clickNth("#edge-cards-add");
          expectEqual(texts("#edge-cards .edge-card-name"), ["New", "Ada", "Cy"], "added");
          expectEqual(texts("#edge-cards .edge-box-n"), ["0", String(a), String(c + 1)], "counts");
          const now = [...document.querySelectorAll("#edge-cards .edge-card")];
          expectEqual([now[1] === rows[0], now[2] === rows[2]], [true, true], "kept rows are the same elements");
          await clickNth("#edge-cards-reset");
        }],
        ["a recursive tree grows and keeps a closed node closed", async () => {
          const count = document.querySelectorAll("#edge-tree .edge-node").length;
          const deep = [...document.querySelectorAll("#edge-tree .edge-node-name")].find((b) => b.textContent.trim() === "r.1.0");
          if (!deep) throw new Error("node r.1.0 not found");
          deep.click();
          await tick();
          await clickNth("#edge-tree-grow");
          const leaves = document.querySelectorAll("#edge-tree .edge-node").length - count;
          if (leaves <= 0) throw new Error(`the tree did not grow (${count} nodes)`);
          expectEqual(deep.isConnected, true, "the deep node is the same element");
          expectEqual(deep.textContent.trim(), "r.1.0 (closed)", "its state");
          deep.click();
          await tick();
        }],
        ["children shown only sometimes read the page's state each time", async () => {
          const toggle = $("#edge-fold .edge-fold-toggle");
          if (text("#edge-fold .edge-fold-toggle") === "hide") {
            toggle.click();
            await tick();
          }
          expectEqual(document.querySelectorAll("#edge-fold .edge-fold-text").length, 0, "hidden");
          toggle.click();
          await tick();
          const count = text("#edge-inc");
          expectEqual(text("#edge-fold .edge-fold-text"), `count ${count}`, "shown");
          await clickNth("#edge-inc");
          expectEqual(text("#edge-fold .edge-fold-text"), `count ${Number(count) + 1}`, "follows the page");
          await clickNth("#edge-fold .edge-box-inc");
          toggle.click();
          await tick();
          toggle.click();
          await tick();
          expectEqual(text("#edge-fold .edge-box-n"), "0", "built afresh");
          toggle.click();
          await tick();
        }],
        ["an error deep in the tree is caught by its boundary", async () => {
          expectEqual(text("#edge-errors .edge-bomb"), "1.0", "renders");
          const before = captured.console.length;
          await clickNth("#edge-break");
          if (!/^caught: /.test(text("#edge-errors .edge-guard-msg"))) throw new Error("not caught");
          // What the boundary caught is reported; only that is expected here.
          const said = captured.console.splice(before);
          const other = said.filter((line) => !/edge-bomb|EdgeBomb|toFixed|null/.test(line));
          captured.console.push(...other);
          await clickNth("#edge-fix");
          await clickNth("#edge-errors .edge-guard-reset");
          expectEqual(text("#edge-errors .edge-guard-msg"), "fine", "reset");
          expectEqual(text("#edge-errors .edge-bomb"), "2.0", "renders again");
        }],
        ["a field two components deep in a modal dialog writes the page's state", async () => {
          const dialog = $("#edge-dialog dialog.edge-modal");
          await clickNth("#edge-open");
          expectEqual([dialog.open, dialog.matches(":modal")], [true, true], "open, modal");
          await typeInto("#edge-dialog .edge-name-input", "Bartholomew");
          expectEqual(text("#edge-summary"), "Bartholo wears m", "the page took part of it");
          expectEqual($("#edge-dialog .edge-name-input").value, "Bartholo", "and the field shows what it took");
        }],
        ["a <select> in the dialog follows its options as they change", async () => {
          const dialog = $("#edge-dialog dialog.edge-modal");
          if (!dialog.open) await clickNth("#edge-open");
          const select = $("#edge-dialog .edge-size");
          select.value = "l";
          select.dispatchEvent(new Event("change", { bubbles: true }));
          await tick();
          expectEqual(text("#edge-summary").endsWith("wears l"), true, "picked l");
          await clickNth("#edge-more-sizes");
          expectEqual([...select.options].map((o) => o.value), ["s", "m", "l", "xl"], "options");
          expectEqual(select.value, "l", "the choice kept");
          select.value = "xl";
          select.dispatchEvent(new Event("change", { bubbles: true }));
          await tick();
          expectEqual(text("#edge-summary").endsWith("wears xl"), true, "picked the new option");
        }],
        ["a close the browser makes tells the page, and what was typed stays", async () => {
          const dialog = $("#edge-dialog dialog.edge-modal");
          if (!dialog.open) await clickNth("#edge-open");
          await typeInto("#edge-dialog .edge-name-input", "Cy");
          // What Escape does: the browser closes the dialog and fires `close`.
          if (typeof dialog.requestClose === "function") dialog.requestClose();
          else dialog.close();
          await tick();
          await new Promise(requestAnimationFrame);
          expectEqual(dialog.open, false, "closed");
          await clickNth("#edge-open");
          expectEqual(dialog.open, true, "opened again from the page's state");
          expectEqual($("#edge-dialog .edge-name-input").value, "Cy", "the field kept its value");
          await clickNth("#edge-close");
          await new Promise(requestAnimationFrame);
          expectEqual(dialog.open, false, "a form with method=dialog closes it");
          await clickNth("#edge-open");
          expectEqual(dialog.open, true, "and the page can open it after that too");
          dialog.close();
          await tick();
          await new Promise(requestAnimationFrame);
        }],
        ["components the page wrote stand in a form a middle component puts in the dialog", async () => {
          const dialog = $("#edge-sheet dialog.edge-modal");
          await clickNth("#edge-sheet-open");
          expectEqual([dialog.open, dialog.matches(":modal")], [true, true], "open, modal");
          expectEqual(!!$("#edge-sheet form.edge-sheet-form .edge-name-input"), true, "the field is mounted inside the form");
          await typeInto("#edge-sheet .edge-name-input", "Ada");
          expectEqual(text("#edge-sheet-summary"), "Ada", "the page's state");
          await clickNth("#edge-sheet .edge-box-inc");
          await clickNth("#edge-sheet .edge-sheet-next");
          expectEqual(text("#edge-sheet .edge-sheet-title"), "Nick step 2", "the middle component's own state");
          expectEqual(text("#edge-sheet .edge-box-n"), "1", "a component among the children kept its state");
          expectEqual($("#edge-sheet .edge-name-input").value, "Ada", "the field kept its value");
          await clickNth("#edge-sheet .edge-sheet-close");
          await new Promise(requestAnimationFrame);
          expectEqual(dialog.open, false, "the form closes it");
          expectEqual(text("#edge-sheet-summary"), "Ada", "and the page kept what was typed");
        }],
      ],
    },
    {
      route: "/edge/places",
      tests: [
        ["children with nothing around them come and go, and follow the page", async () => {
          const show = $("#places-show .edge-show");
          expectEqual(text("#places-show .places-text"), `count ${text("#places-inc")}`, "shown");
          // The row is the <slot> the component wrote, laid out as its children.
          const held = $("#places-show .places-text").parentElement;
          expectEqual([held.localName, held.parentElement === show, getComputedStyle(held).display], ["slot", true, "contents"], "the row");
          await clickNth("#places-show .edge-box-inc");
          await clickNth("#places-inc");
          expectEqual(text("#places-show .places-text"), `count ${text("#places-inc")}`, "follows the page");
          expectEqual(text("#places-show .edge-box-n"), "1", "the child's own state");
          await clickNth("#places-show .edge-show-toggle");
          expectEqual(document.querySelectorAll("#places-show .places-text, #places-show .edge-box").length, 0, "hidden");
          await clickNth("#places-inc");
          await clickNth("#places-show .edge-show-toggle");
          expectEqual(text("#places-show .places-text"), `count ${text("#places-inc")}`, "shown again with the newest state");
          expectEqual(text("#places-show .edge-box-n"), "0", "built afresh");
        }],
        ["rows placed under a tbody are laid out as its rows", async () => {
          if (text("#places-rows-toggle") === "show") await clickNth("#places-rows-toggle");
          const rows = [...document.querySelectorAll("#places-rows .places-row")];
          expectEqual(rows.length, 2, "rows");
          expectEqual(rows.map((row) => getComputedStyle(row).display), ["table-row", "table-row"], "display");
          const [a, b, c] = [...document.querySelectorAll("#places-rows .places-cell")].map((cell) => cell.getBoundingClientRect());
          expectEqual([a.top === b.top, b.left > a.left, c.top > a.top, Math.round(c.left) === Math.round(a.left)], [true, true, true, true], "cells in columns");
          await clickNth("#places-rows-toggle");
          expectEqual(document.querySelectorAll("#places-rows .places-row").length, 0, "hidden");
          await clickNth("#places-rows-toggle");
          expectEqual(texts("#places-rows .places-row .places-cell:last-child"), [text("#places-inc"), String(Number(text("#places-inc")) * 2)], "shown again");
        }],
        ["shapes written in the page are drawn in the component's svg", async () => {
          const SVG = "http://www.w3.org/2000/svg";
          const dots = () => [...document.querySelectorAll("#places-chart .edge-plot .places-dot")];
          const before = dots().length;
          expectEqual(dots().every((dot) => dot.namespaceURI === SVG && dot instanceof SVGCircleElement), true, "SVG circles");
          expectEqual(dots().every((dot) => dot.getBBox().width === 8), true, "drawn");
          await clickNth("#places-point");
          expectEqual(dots().length, before + 1, "follows the list");
          const last = dots()[before];
          last.dispatchEvent(new MouseEvent("click", { bubbles: true }));
          await tick();
          expectEqual(text("#places-picked"), `picked ${last.getAttribute("cx")}`, "its handler reads its row");
          expectEqual($("#places-picked").namespaceURI, "http://www.w3.org/1999/xhtml", "the caption is HTML");
        }],
        ["a loop fills a named slot and stays a loop", async () => {
          const before = texts("#places-bar .edge-bar-actions .places-act");
          expectEqual(before.slice(0, 2), ["save", "close"], "in the slot");
          expectEqual($("#places-bar .edge-bar").getAttribute("data-filled"), "true", "pp.props.actions");
          expectEqual(text("#places-bar .edge-bar-title"), "Bar", "the rest is the default slot");
          await clickNth("#places-action");
          expectEqual(texts("#places-bar .edge-bar-actions .places-act").length, before.length + 1, "a new row");
          await clickNth("#places-bar .places-act", 1);
          expectEqual(text("#places-picked"), "picked close", "a row's handler");
          expectEqual(document.querySelectorAll("#places-bar [slot]").length, 0, "no slot attribute left");
        }],
        ["a change the handler refuses is undone in a checkbox and a select", async () => {
          const box = $("#places-locked");
          box.click();
          await tick();
          expectEqual(box.checked, true, "the checkbox shows its state");
          const select = $("#places-size");
          select.value = "s";
          select.dispatchEvent(new Event("change", { bubbles: true }));
          await tick();
          expectEqual(select.value, "m", "the select shows its state");
        }],
        ["a form reset leaves controlled fields on their state", async () => {
          await typeInto("#places-name", "Grace");
          await typeInto("#places-free", "typed");
          await clickNth("#places-reset");
          expectEqual([$("#places-name").value, $("#places-free").value, $("#places-locked").checked, $("#places-size").value], ["Grace", "start", true, "m"], "after the reset");
        }],
      ],
    },
    {
      route: "/edge/browser",
      tests: [
        ["a modal opened inside a modal is on top, and renders inside both keep them open", async () => {
          const [outer, inner] = [...document.querySelectorAll("#browser-modals dialog")];
          $("#browser-outer-open").focus();
          await clickNth("#browser-outer-open");
          expectEqual([outer.open, outer.matches(":modal"), outer.contains(document.activeElement)], [true, true, true], "the outer modal");
          await clickNth("#browser-outer-inc");
          expectEqual([text("#browser-outer-text"), outer.matches(":modal")], ["outer 2", true], "a render inside it");

          await clickNth("#browser-inner-open");
          expectEqual([inner.matches(":modal"), outer.matches(":modal"), inner.contains(document.activeElement)], [true, true, true], "the inner modal");
          // The inner one is on top: what the outer one holds around it takes no focus.
          $("#browser-outer-inc").focus();
          expectEqual(document.activeElement === $("#browser-outer-inc"), false, "the outer modal is inert around the inner one");
          await typeInto("#browser-inner-field", "Grace");
          await clickNth("#browser-inner-inc");
          expectEqual([text("#browser-inner-text"), text("#browser-outer-text"), $("#browser-inner-field").value], ["inner 3", "outer 3", "Grace"], "a render inside both");
          expectEqual([inner.matches(":modal"), outer.matches(":modal")], [true, true], "both still open");
        }],
        ["a popover inside the modal stays open through the renders inside it", async () => {
          const tip = $("#browser-tip");
          await clickNth("#browser-tip-open");
          expectEqual(tip.matches(":popover-open"), true, "open");
          await clickNth("#browser-tip .edge-box-inc");
          expectEqual([text("#browser-tip .edge-box-n"), tip.matches(":popover-open")], ["1", true], "its own state");
          await clickNth("#browser-inner-inc");
          expectEqual([text("#browser-tip-text"), tip.matches(":popover-open")], ["tip 4", true], "the page's state");
          tip.hidePopover();
        }],
        ["closing the inner modal natively tells the page, and the outer one gives the focus back", async () => {
          const [outer, inner] = [...document.querySelectorAll("#browser-modals dialog")];
          // The browser tells of a close with an event of its own, a frame later.
          const told = new Promise((resolve) => inner.addEventListener("close", resolve, { once: true }));
          inner.close();
          await told;
          await tick();
          expectEqual([inner.open, outer.matches(":modal")], [false, true], "only the inner one closed");
          await clickNth("#browser-inner-open");
          expectEqual(inner.matches(":modal"), true, "opens again");
          await clickNth("#browser-inner-close");
          await clickNth("#browser-outer-close");
          expectEqual([inner.open, outer.open], [false, false], "both closed");
          expectEqual(document.activeElement === $("#browser-outer-open"), true, "focus back on the opener");
        }],
        ["an open modal stays open, modal and focused when its row moves", async () => {
          await clickNth("#browser-rows .browser-row-open", 1);
          const dialog = [...document.querySelectorAll("#browser-rows dialog")].find((d) => d.open);
          expectEqual([text("#browser-rows dialog[open] .browser-row-in"), dialog.matches(":modal")], ["in b", true], "row b's modal");
          const flip = dialog.querySelector(".browser-row-flip");
          flip.focus();
          flip.click();
          await tick();
          expectEqual(texts("#browser-rows .browser-row-open"), ["open c", "open b", "open a"], "the rows moved");
          expectEqual([dialog.isConnected, dialog.open, dialog.matches(":modal")], [true, true, true], "still open and modal");
          expectEqual(document.activeElement === flip, true, "focus kept");
          flip.click();
          await tick();
          flip.click();
          await tick();
          expectEqual([dialog.matches(":modal"), document.activeElement === flip], [true, true], "through two more moves");
          await clickNth("#browser-rows dialog[open] .browser-row-close");
          expectEqual(document.querySelectorAll("#browser-rows dialog[open]").length, 0, "closed");
        }],
        ["the caret stays where the typing left it in a field that rewrites what is typed", async () => {
          // What a keystroke does: the text goes in at the caret, which ends after it.
          const typeAt = async (input, at, typed) => {
            input.focus();
            input.setSelectionRange(at, at);
            input.setRangeText(typed, at, at, "end");
            input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: typed }));
            await tick();
          };
          const upper = $("#browser-upper .edge-filter-input");
          await typeAt(upper, 2, "x");
          expectEqual([upper.value, upper.selectionStart, upper.selectionEnd], ["ABXCD", 3, 3], "upper case");
          const digits = $("#browser-digits .edge-filter-input");
          await typeAt(digits, 2, "x");
          expectEqual([digits.value, digits.selectionStart, digits.selectionEnd], ["1234", 2, 2], "a refused letter");
          await typeAt(digits, 2, "9");
          expectEqual([digits.value, digits.selectionStart], ["12934", 3], "a digit");
          expectEqual(text("#browser-code"), "ABXCD/12934", "the page's state");
        }],
        ["a scrolled list stays where it was scrolled through renders, new rows and removed ones", async () => {
          const list = $("#browser-scroll");
          list.scrollTop = 300;
          await tick();
          const at = list.scrollTop;
          expectEqual(at > 0, true, "scrolled");
          const row = document.querySelectorAll("#browser-scroll .browser-item")[20];
          await clickNth("#browser-inc");
          await clickNth("#browser-list-add");
          await clickNth("#browser-list-drop");
          await clickNth("#browser-list-drop");
          expectEqual(list.scrollTop, at, "scroll position");
          expectEqual(document.querySelectorAll("#browser-scroll .browser-item")[20] === row, true, "the same rows");
          expectEqual(row.textContent.trim(), `item 20 (${text("#browser-inc")})`, "with the newest state");
        }],
        ["a details the reader opened stays open through renders, and a selection stays selected", async () => {
          const details = $("#browser-details");
          $("#browser-summary").click();
          await tick();
          expectEqual(details.open, true, "opened");
          getSelection().selectAllChildren($("#browser-select"));
          await clickNth("#browser-inc");
          expectEqual([details.open, text("#browser-detail")], [true, `detail ${text("#browser-inc")}`], "still open, with the newest state");
          expectEqual(getSelection().toString(), "select me", "still selected");
          $("#browser-summary").click();
          await tick();
          await clickNth("#browser-inc");
          expectEqual(details.open, false, "closed stays closed");
          getSelection().removeAllRanges();
        }],
        ["frames in rows that move are the same frames, and are not loaded again where the browser has moveBefore", async () => {
          const frames = () => [...document.querySelectorAll("#browser-frames .browser-frame")];
          const before = frames();
          for (const frame of before) frame.contentWindow.__ppKept = frame.title;
          await clickNth("#browser-frames-flip");
          await tick(100);
          expectEqual(frames().map((frame) => frame.title), ["three", "two", "one"], "moved");
          expectEqual(frames().every((frame) => before.includes(frame)), true, "the same elements");
          if (typeof Element.prototype.moveBefore === "function") {
            expectEqual(frames().map((frame) => frame.contentWindow.__ppKept), ["three", "two", "one"], "not loaded again");
          }
        }],
      ],
    },
    {
      route: "/fragments",
      tests: [
        ["fragment cells in a <tr> keep their own state and stay in the table's columns", async () => {
          expectEqual(text("#fragments-row .cells-label"), "Cell:0", "initial");
          $("#fragments-row .cells-inc").click();
          await tick();
          $("#fragments-up").click();
          await tick();
          expectEqual(text("#fragments-row .cells-label"), "Cell:1", "own state after a page render");
          expectEqual(text("#fragments-count"), "1", "page state");
          expectEqual(document.querySelectorAll("#fragments-row td").length, 2, "cells in the row");
          const head = $("#fragments-head-a").getBoundingClientRect();
          const cell = $("#fragments-row .cells-label").getBoundingClientRect();
          expectEqual(Math.round(cell.left), Math.round(head.left), "cell sits in the first column");
          expectEqual(Math.round(cell.width), Math.round(head.width), "cell has the column's width");
        }],
        ["fragment rows in a <tbody> keep their own state", async () => {
          $("#fragments-rows .rows-inc").click();
          await tick();
          expectEqual(text("#fragments-rows .rows-label"), "Rows:1", "after click");
          expectEqual(document.querySelectorAll("#fragments-rows tr").length, 2, "rows in the body");
          if ($("#fragments-rows .rows-first").getBoundingClientRect().height === 0) throw new Error("row has no height");
        }],
        ["fragment cells in pp-for rows are one instance per row", async () => {
          document.querySelectorAll("#fragments-loop .cells-inc")[1].click();
          await tick();
          $("#fragments-more").click();
          await tick();
          expectEqual(
            [...document.querySelectorAll("#fragments-loop .cells-label")].map((el) => el.textContent.trim()),
            ["Cell:0", "Cell:1", "Cell:0"],
            "per-row state after a row is added",
          );
          expectEqual(document.querySelectorAll("#fragments-loop tr").length, 3, "rows");
        }],
        ["fragment shapes in <svg> are drawn and keep their own state", async () => {
          const circle = $("#fragments-svg .shape-circle");
          expectEqual(circle.parentElement.localName, "g", "wrapper element");
          expectEqual(circle.getAttribute("r"), "10", "initial radius");
          if (circle.getBoundingClientRect().width === 0) throw new Error("circle is not drawn");
          circle.dispatchEvent(new MouseEvent("click", { bubbles: true }));
          await tick();
          $("#fragments-up").click();
          await tick();
          expectEqual($("#fragments-svg .shape-circle").getAttribute("r"), "12", "own state after a page render");
          expectEqual(Math.round($("#fragments-svg .shape-circle").getBoundingClientRect().width), 24, "drawn width");
          expectEqual($("#fragments-svg .shape-circle"), circle, "the same element, written in place");
          expectEqual([circle.namespaceURI, $("#fragments-svg .shape-rect").getAttribute("width")], ["http://www.w3.org/2000/svg", "12"], "SVG's, both shapes current");
        }],
        ["a loop inside <svg> draws a keyed shape per row", async () => {
          const dots = () => [...document.querySelectorAll("#fragments-dots .dot")];
          const first = dots()[0];
          const before = dots().length;
          expectEqual(first.namespaceURI, "http://www.w3.org/2000/svg", "SVG's element");
          if (first.getBoundingClientRect().width === 0) throw new Error("the dot is not drawn");
          expectEqual($("#fragments-dots").querySelector("template"), null, "no template left");
          await clickNth("#fragments-more");
          expectEqual(dots().length, before + 1, "a dot for the new row");
          expectEqual(dots()[0], first, "the first dot is kept");
          expectEqual(dots().map((dot) => dot.getAttribute("r")), [...Array(before).fill("3"), "5"], "the last row's dot is the big one");
          expectEqual(first.getAttributeNames().sort(), ["class", "cx", "cy", "r"], "only what its author wrote");
        }],
        ["a component in a table is its own tag, where it was written", () => {
          const hosts = "x-table-cells, x-table-rows";
          expectEqual(document.querySelectorAll("#fragments-page > x-table-cells, #fragments-page > x-table-rows").length, 0, "elements beside the table");
          // One for the single row, one for the row pair, one per loop row.
          expectEqual(
            document.querySelectorAll("#fragments-table x-table-cells, #fragments-table x-table-rows").length,
            2 + document.querySelectorAll("#fragments-loop tr").length,
            "elements inside the table",
          );
          for (const host of document.querySelectorAll(hosts)) {
            expectEqual(host instanceof customElements.get(host.localName), true, host.localName + " is browser registered");
            expectEqual(getComputedStyle(host).display, "contents", host.localName + " lays out as its rows and cells");
          }
          expectEqual($("#fragments-row > x-table-cells > td.cells-label") !== null, true, "cells in their row");
          expectEqual(document.querySelectorAll("#fragments-table [style]").length, 0, "attributes the author did not write");
        }],
      ],
    },
    {
      route: "/about",
      tests: [
        ["Card props and its own nested Badge import", () => {
          expectEqual(text("#about-card .card-title"), "Slots", "heading prop");
          expectEqual(text("#about-card .badge"), "v2", "badge text (Card-authored slot)");
          expectEqual($("#about-card .badge-label").getAttribute("data-tone"), "info", "Badge tone prop");
        }],
        ["slot content authored by the page runs in the page's scope", async () => {
          expectEqual(text("#about-message"), "Owner scope: off", "initial");
          $("#about-toggle").click();
          await tick();
          expectEqual(text("#about-message"), "Owner scope: on", "after toggle");
        }],
      ],
    },
    {
      route: "/users/[id]",
      visit: "/users/42",
      tests: [
        ["[id] param reaches the page and a child prop", () => {
          const id = decodeURIComponent(location.pathname.split("/")[2]);
          expectEqual(text("#user-page h1"), `User ${id}`, "server-interpolated param");
          expectEqual(text("#user-page .user-id"), `#${id}`, "prop from {{ params.id | json }}");
        }],
      ],
    },
    {
      route: "/inert-urls",
      tests: [
        ["PreviewImage initial src/srcset", () => {
          expectEqual(attrs("#main"), { src: "/blank.gif", srcset: "/a.jpg 320w, /b.jpg 640w" }, "#main");
        }],
        ["PhotoForm initial src/srcset (hidden, no product)", () => {
          expectEqual(attrs("#photo"), { src: "/blank.gif", srcset: "" }, "#photo");
        }],
        ["PhotoPanel open passes product to PhotoForm", async () => {
          $("#open").click();
          await tick(100);
          expectEqual(attrs("#photo"), { src: "/x.jpg", srcset: "/x.jpg 1x" }, "#photo after open");
          expectEqual(document.querySelectorAll("#photo").length, 1, "#photo count");
          if ($("#photo").closest("[hidden]")) throw new Error("#photo still inside [hidden]");
        }],
      ],
    },
    {
      route: "/my-test",
      tests: [
        ["Form's own onsubmit runs in its scope and cancels the native submit", async () => {
          const input = $("form input[type=text]");
          expectEqual(input.value, "John Doe", "user-name prop seeds the state");
          await typeInto("form input[type=text]", "Jane");
          expectEqual($("form input[type=text]").value, "Jane", "controlled input after typing");
          // Registered after the component's listener, so it sees the outcome;
          // it cancels a submit the handler let through, or the page would reload.
          let prevented = null;
          const probe = (e) => {
            prevented = e.defaultPrevented;
            e.preventDefault();
          };
          document.addEventListener("submit", probe, { once: true });
          $("form button[type=submit]").click();
          await tick();
          document.removeEventListener("submit", probe);
          expectEqual(prevented, true, "handleSubmit called preventDefault");
        }],
      ],
    },
    {
      route: "/native",
      tests: [
        ["PulsePoint registers real custom elements and preserves local state", async () => {
          const first = $("x-native-counter");
          expectEqual(first instanceof customElements.get("x-native-counter"), true, "registered host");
          expectEqual(first.hasAttribute("pp-props"), false, "private boundary");
          await clickNth("x-native-counter button");
          await clickNth("#rename-counter");
          expectEqual(first === $("x-native-counter"), true, "same host");
          expectEqual(texts("x-native-counter button").join("|"), "Pears: 1|Plums: 0", "independent counters");
          await clickNth("#rename-counter");
        }],
        ["browser-created counter works outside the PulsePoint page", async () => {
          const node = document.createElement("x-native-counter");
          node.setAttribute("label", "Berries");
          document.body.append(node);
          try {
            await tick();
            node.querySelector("button").click();
            await tick();
            expectEqual(node.textContent.trim(), "Berries: 1", "standalone state");
            node.setAttribute("label", "Limes");
            await tick();
            expectEqual(node.textContent.trim(), "Limes: 1", "native attribute update");
            expectEqual(node.hasAttribute("pp-props"), false, "no marker");
          } finally {
            node.remove();
          }
        }],
        ["a component's <style> is scoped to its tag", () => {
          const inside = $("#native-swatches x-swatch .swatch-text");
          const beside = $("#native-swatch-beside");
          expectEqual(document.querySelectorAll("#native-swatches style").length, 0, "no <style> in its element");
          expectEqual(getComputedStyle(inside).color, "rgb(200, 0, 0)", "its own rule");
          expectEqual(getComputedStyle(beside).color === "rgb(200, 0, 0)", false, "not beside it");
        }],
        ["moveBefore moves a counter without tearing it down", async () => {
          const node = document.createElement("x-native-counter");
          node.props = { label: "Moved" };
          document.body.append(node);
          try {
            await tick();
            node.querySelector("button").click();
            await tick();
            const button = node.querySelector("button");
            if (typeof document.body.moveBefore === "function") {
              document.body.moveBefore(node, document.body.firstChild);
            } else {
              document.body.insertBefore(node, document.body.firstChild);
            }
            await tick();
            expectEqual(node.querySelector("button"), button, "same body");
            node.querySelector("button").click();
            await tick();
            expectEqual(node.textContent.trim(), "Moved: 2", "state kept and counted on");
          } finally {
            node.remove();
          }
        }],
        ["a script hands a counter its props as a property of the element", async () => {
          const node = document.createElement("x-native-counter");
          node.props = { label: "Kiwis" };
          document.body.append(node);
          try {
            await tick();
            expectEqual(node.textContent.trim(), "Kiwis: 0", "props set before it was connected");
            node.querySelector("button").click();
            node.props = { label: "Figs" };
            await tick();
            expectEqual(node.textContent.trim(), "Figs: 1", "new props, same state");
            expectEqual(JSON.stringify(node.props), '{"label":"Figs"}', "props read back");
            expectEqual(node.getAttributeNames().length, 0, "nothing written on the element");
            const first = $("x-native-counter");
            expectEqual(JSON.stringify(first.props), '{"label":"Apples"}', "a tag's props read back");
            expectEqual(first.getAttributeNames().length, 0, "nothing written on the tag's element either");
          } finally {
            node.remove();
          }
        }],
      ],
    },
    {
      route: "/web-components",
      tests: [
        ["native property, slot and custom event round trip", async () => {
          const host = $("demo-picker");
          const button = host.shadowRoot.querySelector("button");
          expectEqual(button.textContent, "Pick Apple", "initial property");
          expectEqual(host.shadowRoot.querySelector("slot").assignedElements().length, 1, "slot");
          await clickNth("#next-fruit");
          expectEqual(button.textContent, "Pick Lime", "same shadow button updated");
          button.click();
          await new Promise(requestAnimationFrame);
          expectEqual(text("#picked-fruit"), "Lime", "event detail");
        }],
        ["the element is the one its author wrote, carrying only what was written", async () => {
          const host = $("demo-picker");
          expectEqual(host.getAttributeNames(), [], "no binding or handler attribute");
          await clickNth("#next-fruit");
          expectEqual($("demo-picker"), host, "the same element after a switch");
          expectEqual(Object.prototype.hasOwnProperty.call(host, "selectedItem"), false, "handed through its setter, never shadowing it");
          await clickNth("#next-fruit");
        }],
      ],
    },
    {
      route: "/react/props",
      tests: [
        ["each row of a loop renders the component it chooses, and only a changed choice mounts afresh", async () => {
          const shown = () => [...document.querySelectorAll("#rx-dynamic-rows > *")].map((el) => el.localName + ":" + el.textContent.trim());
          const word = $("#rx-field input").value.toUpperCase();
          expectEqual(shown(), ["x-dynamic:" + word, "x-dynamic:" + word], "two labels");
          const second = $("#rx-dynamic-rows > :nth-child(2) .rx-label");
          await clickNth("#rx-dynamic-rows-flip");
          expectEqual([!!$("#rx-dynamic-rows > :nth-child(1) .rx-scope"), $("#rx-dynamic-rows > :nth-child(2) .rx-label")], [true, second], "the first row is a ScopeProbe, the second kept");
          await clickNth("#rx-dynamic-rows-flip");
          expectEqual(shown(), ["x-dynamic:" + word, "x-dynamic:" + word], "back to two labels");
        }],
        ["a binding that throws renders the nearest error boundary's fallback, and recovers", async () => {
          expectEqual([text("#rx-boundary .rx-boundary-status"), text("#rx-boundary .rx-shout")], ["healthy", "ADA"], "before");
          await clickNth("#rx-break");
          const status = text("#rx-boundary .rx-boundary-status");
          if (!status.startsWith("caught: ")) throw new Error(`the boundary did not catch it: ${status}`);
          expectEqual(text("#rx-boundary .rx-shout"), "", "the failing binding renders nothing");
          await clickNth("#rx-recover");
          expectEqual([text("#rx-boundary .rx-boundary-status"), text("#rx-boundary .rx-shout")], ["healthy", "ADA"], "after recovering");
        }],
        ["a key on a component's tag mounts the component afresh when it changes", async () => {
          const tile = $("#rx-keyed-tag .rx-tile");
          await clickNth("#rx-keyed-tag .rx-tile-inc");
          expectEqual(text("#rx-keyed-tag .rx-tile-inc"), "1", "the tile's own state");
          await clickNth("#rx-dynamic-swap");
          expectEqual($("#rx-keyed-tag .rx-tile") !== tile && !tile.isConnected, true, "a new tile");
          expectEqual(text("#rx-keyed-tag .rx-tile-inc"), "0", "it starts afresh");
          expectEqual([...$("#rx-keyed-tag").children].map((el) => el.localName), ["p", "x-tile"], "where it was written");
          await clickNth("#rx-dynamic-swap");
        }],
        ["a key outside a list mounts the element afresh when it changes", async () => {
          const box = $("#rx-keyed .rx-keyed");
          await clickNth("#rx-keyed .rx-tile-inc");
          expectEqual(text("#rx-keyed .rx-tile-inc"), "1", "the tile's own state");
          await clickNth("#rx-dynamic-swap");
          expectEqual($("#rx-keyed .rx-keyed") !== box && !box.isConnected, true, "a new element");
          expectEqual(text("#rx-keyed .rx-tile-inc"), "0", "the tile below it starts afresh");
          await clickNth("#rx-dynamic-swap");
          expectEqual(text("#rx-keyed em"), "Label", "keyed by the value again");
        }],
        ["<x-dynamic> is the component its value names, swapped for another", async () => {
          const label = $("#rx-dynamic .rx-label");
          expectEqual(!!label, true, "a Label to start");
          expectEqual(text("#rx-dynamic"), text("#rx-label"), "with the page's word");
          await clickNth("#rx-dynamic-swap");
          expectEqual($("#rx-dynamic .rx-label"), null, "the Label is gone");
          expectEqual(text("#rx-dynamic"), text("#rx-scope"), "a ScopeProbe in its place");
          await clickNth("#rx-dynamic-swap");
          expectEqual(!!$("#rx-dynamic .rx-label") && $("#rx-dynamic .rx-label") !== label, true, "a new Label");
        }],
        ["pp.props in a script-less component, fed by lifted state", async () => {
          expectEqual(text("#rx-label"), "HELLO", "label from pp.props.text");
          await typeInto("#rx-field input", "hello world");
          expectEqual(text("#rx-label"), "HELLO WORLD", "sibling re-rendered from the parent's state");
          expectEqual($("#rx-field input").value, "hello world", "controlled input");
        }],
        ["a literal brace shows as written, beside a binding", async () => {
          const code = $("#rx-literal");
          const word = $("#rx-field input").value;
          expectEqual([text("#rx-literal"), code.title], ["{word} is " + word, "{word}"], "text and attribute");
          await typeInto("#rx-field input", "braced");
          expectEqual(text("#rx-literal"), "{word} is braced", "after typing");
          await typeInto("#rx-field input", word);
          expectEqual($("#rx-literal"), code, "the same element");
        }],
        ["escaped markup and ${…} show as written, beside a binding", async () => {
          const sample = $("#rx-sample");
          const word = $("#rx-field input").value;
          expectEqual(text("#rx-sample"), "<b>{word}</b> shows " + word + ", ${word} is text", "as written");
          await typeInto("#rx-field input", "sampled");
          expectEqual(text("#rx-sample"), "<b>{word}</b> shows sampled, ${word} is text", "after typing");
          await typeInto("#rx-field input", word);
          expectEqual($("#rx-sample"), sample, "the same element");
        }],
        ["an array value is its entries in order", async () => {
          const word = $("#rx-field input").value;
          const out = $("#rx-lengths");
          expectEqual(text("#rx-lengths"), word.split(" ").map((w) => "[" + w.length + "]").join(""), "text");
          expectEqual(out.title, word.split(" ").join(""), "attribute");
          await typeInto("#rx-field input", "ab c");
          expectEqual(text("#rx-lengths"), "[2][1]", "after typing");
          await typeInto("#rx-field input", word);
          expectEqual($("#rx-lengths"), out, "the same element");
        }],
        ["the rest of a component's props spread on its root", async () => {
          const chip = $("#rx-chip .rx-chip");
          const word = $("#rx-field input").value;
          expectEqual(chip.getAttribute("title"), word, "title from the spread");
          expectEqual(chip.getAttribute("data-tone"), "warm", "written beside it");
          expectEqual(chip.hasAttribute("tone") || chip.hasAttribute(":..."), false, "no prop it took out, no mark");
          await typeInto("#rx-field input", "solo");
          expectEqual(chip.getAttribute("title"), "solo", "title follows");
          expectEqual(chip.hasAttribute("lang"), false, "an entry gone is removed");
          await typeInto("#rx-field input", word);
          expectEqual(chip.getAttribute("lang"), word.includes(" ") ? "en" : null, "and comes back");
          expectEqual($("#rx-chip .rx-chip"), chip, "the same element");
        }],
        ["a root handler reads the latest props", async () => {
          await clickNth("#rx-pick .rx-pick");
          await clickNth("#rx-pick .rx-pick");
          expectEqual(text("#rx-picks"), "2", "picks");
          expectEqual(text("#rx-pick"), "3", "next value shown");
        }],
        ["composition forwards pp.props, and a callback drills through three levels", async () => {
          expectEqual(text("#rx-primary"), "Save", "label forwarded to the inner component");
          // The id is on the display: contents host; the button is inside it.
          await clickNth("#rx-primary .rx-pick");
          expectEqual(text("#rx-saved"), "Save", "callback forwarded to the inner component");
          await clickNth("#rx-relay .rx-pick");
          await clickNth("#rx-relay .rx-pick");
          expectEqual(text("#rx-hits"), "2", "drilled callback sees the latest state");
        }],
        ["a component cannot see its parent's variables", () => {
          expectEqual(text("#rx-scope"), "undefined", "typeof secret");
        }],
      ],
    },
    {
      route: "/react/children",
      tests: [
        ["children passed through one and two components stay the page's", async () => {
          expectEqual([text("#rx-pass-kid"), text("#rx-titled-kid")], ["0", "0"], "initial");
          await clickNth("#rx-children-inc");
          expectEqual([text("#rx-pass-kid"), text("#rx-titled-kid")], ["1", "1"], "after page update");
          expectEqual(document.querySelectorAll("#rx-children template").length, 0, "unrendered slot templates");
        }],
        ["a passing component's own markup keeps its own scope", async () => {
          const kid = document.querySelector("#rx-titled-kid");
          const own = document.querySelector("#rx-titled .rx-own");
          expectEqual(text("#rx-titled .rx-own"), "T:0", "own heading");
          await clickNth("#rx-titled .rx-own-inc");
          expectEqual(text("#rx-titled .rx-own"), "T:1", "own state");
          expectEqual(text("#rx-titled-kid"), text("#rx-pass-kid"), "children unaffected");
          await clickNth("#rx-children-inc");
          expectEqual([document.querySelector("#rx-titled-kid"), document.querySelector("#rx-titled .rx-own")], [kid, own], "both written in place");
        }],
        ["a render prop's children read the values its <slot> hands", async () => {
          const count = text("#rx-pass-kid");
          const kids = [...document.querySelectorAll(".rx-each-kid")];
          expectEqual(texts(".rx-each-kid"), ["0:a", "1:b", "2:c"].map((s) => s + count), "item and index from the slot, count from the page");
          await clickNth("#rx-children-inc");
          const next = text("#rx-pass-kid");
          expectEqual(texts(".rx-each-kid"), ["0:a", "1:b", "2:c"].map((s) => s + next), "after page update");
          expectEqual([...document.querySelectorAll(".rx-each-kid")], kids, "written in place");
        }],
        ["children repeated in the child's own loop stay current", async () => {
          const before = texts(".rx-repeat-kid");
          const copies = [...document.querySelectorAll(".rx-repeat-kid")];
          expectEqual(before.length, 3, "one copy per row");
          await clickNth("#rx-children-inc");
          const count = text("#rx-pass-kid");
          expectEqual(texts(".rx-repeat-kid"), [count, count, count], "every copy updated");
          expectEqual([...document.querySelectorAll(".rx-repeat-kid")], copies, "each copy written in place");
        }],
        ["children from a page loop survive the wrapper's own re-render", async () => {
          const count = text("#rx-pass-kid");
          expectEqual(texts("#rx-tiles .rx-tile-body"), ["a", "b", "c"].map((l) => l + count), "loop variable in children");
          await clickNth("#rx-children-inc");
          const next = text("#rx-pass-kid");
          await clickNth("#rx-tiles .rx-tile-inc", 1);
          expectEqual(texts("#rx-tiles .rx-tile-body"), ["a", "b", "c"].map((l) => l + next), "no rollback after the wrapper rendered");
          expectEqual(texts("#rx-tiles .rx-tile-inc"), ["0", "1", "0"], "wrapper state");
        }],
        ["a row's children passed on through two components read the row, and keep their state", async () => {
          const kids = () => [...document.querySelectorAll("#rx-nested .rx-nested-kid")].map((el) => el.textContent);
          const count = text("#rx-children-inc").replace("count: ", "");
          expectEqual(kids(), ["x" + count, "y" + count], "each row's name");
          const [x, y] = document.querySelectorAll("#rx-nested .rx-nested-row");
          await clickNth("#rx-nested .rx-tile-inc", 1);
          expectEqual(text("#rx-nested .rx-nested-row:nth-child(2) .rx-tile-inc"), "1", "the second tile's own state");
          await clickNth("#rx-nested-reverse");
          expectEqual([...document.querySelectorAll("#rx-nested .rx-nested-row")], [y, x], "rows moved, not made again");
          expectEqual(kids(), ["y" + count, "x" + count], "after reversing");
          expectEqual(text("#rx-nested .rx-nested-row:first-child .rx-tile-inc"), "1", "state moved with its row");
          await clickNth("#rx-children-inc");
          const next = String(Number(count) + 1);
          expectEqual(kids(), ["y" + next, "x" + next], "the page's state reaches them");
          await clickNth("#rx-nested-reverse");
        }],
      ],
    },
    {
      route: "/react/lists",
      tests: [
        ["keyed rows keep their state through a reverse", async () => {
          await clickNth(".rx-todo-inc", 0);
          await clickNth("#rx-todos-reverse");
          expectEqual(texts(".rx-todo-label"), ["four", "three", "two", "one"], "order");
          expectEqual(texts(".rx-todo-n"), ["0", "0", "0", "1"], "state followed its key");
        }],
        ["a ref on each row's tag is handed the row's root", async () => {
          await clickNth("#rx-table-refs");
          expectEqual(text("#rx-table-seen"), "a:tr b:tr c:tr", "each row's <tr>");
          await clickNth("#rx-table-reverse");
          await clickNth("#rx-table-refs");
          expectEqual(text("#rx-table-seen"), "a:tr b:tr c:tr", "still held after a reverse");
          await clickNth("#rx-table-reverse");
        }],
        ["a row's remove callback removes that row", async () => {
          const before = texts(".rx-todo-label");
          await clickNth(".rx-todo-rm", 1);
          expectEqual(texts(".rx-todo-label"), before.filter((_, i) => i !== 1), "remaining rows");
        }],
        ["<tr> components with state in a keyed table loop", async () => {
          expectEqual(texts(".rx-tr-name"), ["a", "b", "c"], "rows mounted");
          await clickNth(".rx-tr-toggle", 0);
          await clickNth("#rx-table-reverse");
          expectEqual(texts(".rx-tr-toggle"), ["off", "off", "on"], "state followed its key");
          expectEqual(document.querySelectorAll("#rx-table tbody > script").length, 0, "scripts left in <tbody>");
        }],
        ["a row the loop moves keeps the focus where the browser has moveBefore", async () => {
          const buttons = () => [...document.querySelectorAll(".rx-todo-inc")];
          const labels = texts(".rx-todo-label");
          // The last row goes to the front: a reverse keeps the first row in place and moves the others.
          const focused = buttons()[buttons().length - 1];
          focused.focus();
          expectEqual(document.activeElement === focused, true, "focused before the move");
          await clickNth("#rx-todos-reverse");
          expectEqual(texts(".rx-todo-label"), [...labels].reverse(), "order");
          expectEqual(buttons()[0] === focused, true, "the moved row is the same element");
          if ("moveBefore" in Element.prototype) {
            expectEqual(document.activeElement === focused, true, "focus kept through the move");
          }
          await clickNth("#rx-todos-reverse");
        }],
      ],
    },
    {
      route: "/react/context",
      tests: [
        ["a consumer passed as children, and a nested provider", async () => {
          expectEqual([text("#rx-theme-outer"), text("#rx-theme-inner")], ["dark", "inner-dark"], "initial");
          await clickNth("#rx-theme-toggle");
          expectEqual([text("#rx-theme-outer"), text("#rx-theme-inner")], ["light", "inner-light"], "after toggle");
        }],
        ["a new value is told to the consumers, whose elements stay", async () => {
          const outer = $("#rx-theme-outer").firstElementChild;
          const inner = $("#rx-theme-inner").firstElementChild;
          const before = text("#rx-theme-outer");
          await clickNth("#rx-theme-toggle");
          expectEqual(text("#rx-theme-outer") !== before, true, "the value changed");
          expectEqual([$("#rx-theme-outer").firstElementChild, $("#rx-theme-inner").firstElementChild], [outer, inner], "the same consumers");
          await clickNth("#rx-theme-toggle");
          expectEqual(text("#rx-theme-outer"), before, "and back");
        }],
        ["a provider is no element: its children are the section's own", () => {
          expectEqual(
            [...document.querySelectorAll("#rx-context > *")].map((el) => el.localName).filter((n) => n !== "script"),
            ["h1", "button", "x-frame", "div", "div", "div", "ul", "ul", "button", "div", "button"],
            "the section's children",
          );
        }],
        ["each row holds its own provider, which moves with it", async () => {
          const rows = () => [...document.querySelectorAll("#rx-theme-rows .rx-theme")];
          const theme = text("#rx-theme-outer");
          expectEqual(rows().map((el) => el.textContent.trim()), [`a-${theme}`, `b-${theme}`], "initial");
          const first = rows()[0];
          await clickNth("#rx-rows-reverse");
          expectEqual(rows().map((el) => el.textContent.trim()), [`b-${theme}`, `a-${theme}`], "reversed");
          expectEqual(rows()[1], first, "the row of a kept its consumer");
          expectEqual([...document.querySelectorAll("#rx-theme-rows li > *")].map((el) => el.localName), ["x-theme-label", "x-theme-label"], "no provider element");
          await clickNth("#rx-rows-reverse");
        }],
        ["each row is a provider of its own, kept by its key", async () => {
          const rows = () => [...document.querySelectorAll("#rx-theme-top-rows .rx-theme")];
          const theme = text("#rx-theme-outer");
          expectEqual(rows().map((el) => el.textContent.trim()), [`a-top-${theme}`, `b-top-${theme}`], "initial");
          const first = rows()[0];
          await clickNth("#rx-rows-reverse");
          expectEqual(rows().map((el) => el.textContent.trim()), [`b-top-${theme}`, `a-top-${theme}`], "reversed");
          expectEqual(rows()[1], first, "the row of a kept its consumer");
          expectEqual([...document.querySelectorAll("#rx-theme-top-rows > *")].map((el) => el.localName), ["li", "li"], "the rows are what the provider holds");
          await clickNth("#rx-rows-reverse");
        }],
        ["siblings share a context value and its updater", async () => {
          await clickNth("#rx-store-inc button");
          await clickNth("#rx-store-inc button");
          expectEqual(text("#rx-store-count"), "2", "count");
        }],
        ["an imperative handle through a ref prop", async () => {
          await clickNth("#rx-handle .rx-handle-inc");
          expectEqual(text("#rx-handle .rx-handle-value"), "6", "own state");
          await clickNth("#rx-handle-reset");
          expectEqual(text("#rx-handle .rx-handle-value"), "0", "reset through the handle");
        }],
      ],
    },
    {
      route: "/examples",
      tests: [
        ["the index links to every example", () => {
          expectEqual(
            [...document.querySelectorAll("#ex-index a")].map((a) => a.getAttribute("href")),
            ["/examples/todo", "/examples/accordion", "/examples/form", "/examples/modal", "/examples/menu"],
            "links",
          );
        }],
      ],
    },
    {
      route: "/examples/todo",
      tests: [
        ["adding a todo through the controlled form", async () => {
          expectEqual($("#ex-todo-add").disabled, true, "add is disabled while the input is empty");
          await typeInto("#ex-todo-new", "Test it");
          expectEqual($("#ex-todo-add").disabled, false, "add is enabled once there is text");
          await clickNth("#ex-todo-add");
          expectEqual(texts(".ex-todo-text"), ["Write the component", "Pass it props", "Ship it", "Test it"], "list");
          expectEqual($("#ex-todo-new").value, "", "input cleared");
          expectEqual(text("#ex-todo-left"), "3 of 4 left", "derived count");
        }],
        ["toggling and filtering", async () => {
          const count = $("#ex-todo-left b");
          await clickNth(".ex-todo-done", 1);
          expectEqual(text("#ex-todo-left"), "2 of 4 left", "after toggle");
          expectEqual($("#ex-todo-left b"), count, "the text beside it was written, the <b> kept");
          await clickNth("#ex-todo-show-done");
          expectEqual(texts(".ex-todo-text"), ["Write the component", "Pass it props"], "done only");
          await clickNth("#ex-todo-show-all");
          expectEqual(texts(".ex-todo-text").length, 4, "all again");
        }],
        ["a row edits with its own draft and keeps it through a removal above it", async () => {
          await clickNth(".ex-todo-mode", 2);
          const edit = document.querySelectorAll(".ex-todo-edit")[2];
          edit.value = "Ship it today";
          edit.dispatchEvent(new Event("input", { bubbles: true }));
          await tick();
          await clickNth(".ex-todo-remove", 0);
          expectEqual(texts(".ex-todo-mode"), ["edit", "save", "edit"], "the row being edited moved up, still editing");
          await clickNth(".ex-todo-mode", 1);
          expectEqual(texts(".ex-todo-text"), ["Pass it props", "Ship it today", "Test it"], "renamed");
        }],
        ["a control's state is its property, and it carries only what its author wrote", async () => {
          const boxes = () => [...document.querySelectorAll(".ex-todo-done")];
          const before = boxes().map((box) => box.checked);
          // A box moved without its state following is shown as the state
          // says at the row's next render (here, its own edit mode).
          boxes()[0].checked = !before[0];
          await clickNth(".ex-todo-mode", 0);
          expectEqual(boxes().map((box) => box.checked), before, "the state shown again");
          await clickNth(".ex-todo-mode", 0);
          const written = [...document.querySelectorAll("#ex-todo input")].map((el) => el.getAttributeNames().sort().join(" "));
          expectEqual(
            written.filter((names) => /\b(value|checked|defaultvalue|defaultchecked)\b|data-pp-/.test(names)),
            [],
            "no value, checked or data-pp- attribute on a control",
          );
        }],
      ],
    },
    {
      route: "/examples/accordion",
      tests: [
        ["each item opens on its own", async () => {
          const hidden = () => [...document.querySelectorAll(".ex-acc-body")].map((el) => el.hidden);
          expectEqual(hidden(), [false, true, true], "the first starts open");
          await clickNth(".ex-acc-head", 1);
          expectEqual(hidden(), [false, false, true], "after opening the second");
        }],
        ["children read their row and the page's state, and call the page's handler", async () => {
          expectEqual(texts(".ex-acc-answer")[2], "The component that wrote them.", "row value");
          await clickNth(".ex-acc-vote", 1);
          await clickNth(".ex-acc-vote", 1);
          await clickNth(".ex-acc-vote", 2);
          expectEqual(texts(".ex-acc-vote"), ["helpful (0)", "helpful (2)", "helpful (1)"], "per-row votes");
          expectEqual(text("#ex-acc-total"), "3 votes", "page total");
        }],
        ["a reorder moves the items with their state and their children", async () => {
          const items = [...document.querySelectorAll(".ex-acc")];
          await clickNth("#ex-acc-reverse");
          expectEqual(texts(".ex-acc-vote"), ["helpful (1)", "helpful (2)", "helpful (0)"], "votes followed their rows");
          expectEqual([...document.querySelectorAll(".ex-acc-body")].map((el) => el.hidden), [true, false, false], "open state followed");
          expectEqual([...document.querySelectorAll(".ex-acc")].map((el) => items.indexOf(el)), [2, 1, 0], "same elements, moved");
        }],
        ["a row of two elements moves as one, its elements kept", async () => {
          const shape = () => [...document.querySelectorAll("#ex-acc-votes > *")].map((el) => `${el.localName}:${el.textContent}`);
          const before = [...document.querySelectorAll("#ex-acc-votes > *")];
          expectEqual(shape().filter((_, i) => i % 2 === 0).map((s) => s.slice(0, 2)), ["dt", "dt", "dt"], "a dt starts each row");
          await clickNth("#ex-acc-reverse");
          const after = [...document.querySelectorAll("#ex-acc-votes > *")];
          expectEqual(after.map((el) => before.indexOf(el)), [4, 5, 2, 3, 0, 1], "rows moved whole, elements kept");
          // The first item on screen is the first row's question.
          const count = after[1].querySelector(".ex-acc-count");
          const votes = Number(count.textContent);
          await clickNth(".ex-acc-vote", 0);
          expectEqual(document.querySelectorAll("#ex-acc-votes > *")[1], after[1], "the same dd");
          expectEqual(after[1].querySelector(".ex-acc-count"), count, "the same count");
          expectEqual(Number(count.textContent), votes + 1, "its count was written in place");
        }],
        ["a loop inside a row adds a mark per vote, keeping the ones there", async () => {
          const dd = document.querySelectorAll("#ex-acc-votes dd")[0];
          const marks = [...dd.querySelectorAll(".ex-acc-mark")];
          expectEqual(marks.length, Number(dd.querySelector(".ex-acc-count").textContent), "one mark per vote");
          await clickNth(".ex-acc-vote", 0);
          const now = [...dd.querySelectorAll(".ex-acc-mark")];
          expectEqual(now.length, marks.length + 1, "a mark was added");
          expectEqual(now.slice(0, marks.length), marks, "the marks there were kept");
        }],
      ],
    },
    {
      route: "/examples/form",
      tests: [
        ["errors wait until a field was left or the form was submitted", async () => {
          const shown = () => [...document.querySelectorAll(".ex-field-error")].map((el) => !el.hidden);
          expectEqual(shown(), [false, false], "nothing shown at first");
          expectEqual(text("#ex-form-status"), "Incomplete", "status");
          await clickNth("#ex-form-submit");
          expectEqual(shown(), [true, true], "both shown after submit");
          expectEqual(texts(".ex-field-error"), ["Enter at least two letters", "Enter an email address"], "messages");
        }],
        ["controlled fields clear their errors and submit", async () => {
          await typeInto("#ex-form-name input", "Ada");
          await typeInto("#ex-form-email input", "ada@example.com");
          expectEqual($("#ex-form-name input").value, "Ada", "controlled value");
          expectEqual([...document.querySelectorAll(".ex-field-error")].map((el) => !el.hidden), [false, false], "errors gone");
          expectEqual(text("#ex-form-status"), "Ready", "status before submit");
          await clickNth("#ex-form-submit");
          expectEqual(text("#ex-form-status"), "Welcome, Ada <ada@example.com> (Team)", "status after submit");
        }],
        ["reset empties the fields", async () => {
          await clickNth("#ex-form-reset");
          expectEqual([$("#ex-form-name input").value, $("#ex-form-email input").value], ["", ""], "values");
          expectEqual(text("#ex-form-status"), "Incomplete", "status");
        }],
        ["the plan's select and the bio follow the state, and reset returns them", async () => {
          const select = $("#ex-form-plan select");
          const bio = $("#ex-form-bio textarea");
          expectEqual([...select.options].map((option) => option.value), ["Free", "Team", "Business"], "options from a loop");
          expectEqual(select.value, "Team", "the state's plan");
          select.value = "Business";
          select.dispatchEvent(new Event("change", { bubbles: true }));
          await new Promise(requestAnimationFrame);
          await typeInto("#ex-form-bio textarea", "Hello");
          expectEqual([select.value, bio.value], ["Business", "Hello"], "after the user's changes");
          await clickNth("#ex-form-reset");
          expectEqual([$("#ex-form-plan select"), $("#ex-form-bio textarea")], [select, bio], "the same controls");
          expectEqual([select.value, bio.value], ["Team", ""], "reset");
          expectEqual([select.getAttributeNames(), bio.getAttributeNames()], [[], []], "no binding or handler attribute");
        }],
        ["a native input inside a component is a control of the page's form", async () => {
          const form = $("#ex-form-seats");
          const input = $("#ex-form-seats .ex-quantity-value");
          const value = () => new FormData(form).get("seats");
          expectEqual($("#ex-form-seats x-quantity").constructor.formAssociated, undefined, "the tag itself is no form control");
          expectEqual([...form.elements].includes(input), true, "one of the form's elements");
          expectEqual($("#ex-form-seats-label").control, input, "its label's control");
          expectEqual(value(), "1", "submitted value");
          await clickNth("#ex-form-seats .ex-quantity-inc");
          expectEqual(value(), "2", "after +");
          await clickNth("#ex-form-seats .ex-quantity-dec");
          await clickNth("#ex-form-seats .ex-quantity-dec");
          expectEqual([value(), form.checkValidity()], ["0", false], "below its min, invalid");
          expectEqual(input.matches(":invalid"), true, ":invalid");
          await clickNth("#ex-form-seats-reset");
          expectEqual([input.value, value(), form.checkValidity()], ["1", "1", true], "reset");
        }],
        ["a field's input carries only what its author wrote", () => {
          expectEqual(
            [...document.querySelectorAll(".ex-field-input")].map((el) => el.getAttributeNames().sort().join(" ")),
            ["class type", "class type"],
            "attributes",
          );
        }],
      ],
    },
    {
      route: "/examples/modal",
      tests: [
        ["the dialog opens modal from the page's state, where it is written", async () => {
          const dialog = $("#ex-modal dialog.ex-modal");
          if (!dialog) throw new Error("the dialog is not where the page wrote it");
          expectEqual(dialog.open, false, "closed at first");
          await clickNth("#ex-modal-open");
          expectEqual([dialog.open, dialog.matches(":modal")], [true, true], "open, in the top layer");
          expectEqual(text("#ex-modal-state"), "open", "the page's state");
          expectEqual(text(".ex-modal-title"), "Counter", "title prop");
        }],
        ["its children keep reading the page's state while it is open", async () => {
          const dialog = $("#ex-modal dialog.ex-modal");
          await clickNth("#ex-modal-inc");
          await clickNth("#ex-modal-inc");
          expectEqual(text("#ex-modal-count"), "Count is 2", "children");
          expectEqual(text("#ex-modal-open"), "Open (2)", "the page rendered too");
          expectEqual($("#ex-modal dialog.ex-modal"), dialog, "the same dialog, never moved");
        }],
        ["closing goes through the callback prop", async () => {
          await clickNth(".ex-modal-close");
          expectEqual([$(".ex-modal").open, text("#ex-modal-state")], [false, "closed"], "closed by its button");
        }],
        ["a close the browser makes (Escape) reaches the page too", async () => {
          await clickNth("#ex-modal-open");
          const dialog = $(".ex-modal");
          // What Escape does: the browser closes the dialog and fires `close`.
          if (typeof dialog.requestClose === "function") dialog.requestClose();
          else dialog.close();
          await tick();
          await new Promise(requestAnimationFrame);
          expectEqual([dialog.open, text("#ex-modal-state")], [false, "closed"], "closed by the browser");
          await clickNth("#ex-modal-open");
          expectEqual(dialog.open, true, "opens again");
          await clickNth(".ex-modal-close");
        }],
        ["the dialog its ref names carries no pp-ref", () => {
          expectEqual($(".ex-modal").getAttributeNames().sort(), ["class"], "attributes");
        }],
      ],
    },
    {
      route: "/examples/menu",
      tests: [
        ["the button toggles a native popover", async () => {
          const list = $("#ex-menu .ex-menu-list");
          expectEqual(list.matches(":popover-open"), false, "closed at first");
          expectEqual($("#ex-menu .ex-menu-button").popoverTargetElement, list, "the button's popover");
          await clickNth("#ex-menu .ex-menu-button");
          expectEqual(list.matches(":popover-open"), true, "open");
          expectEqual(texts("#ex-menu .ex-menu-item"), ["Copy", "Rename", "Delete"], "items from a prop");
        }],
        ["picking an item closes it and tells the page", async () => {
          await clickNth("#ex-menu .ex-menu-item", 1);
          expectEqual($("#ex-menu .ex-menu-list").matches(":popover-open"), false, "closed");
          expectEqual(text("#ex-menu-picked"), "Rename", "the page's state");
        }],
      ],
    },
  ];

  // Cross-route behavior: only in "Run all routes", after every route ran.
  const navigationTests = [
    ["layout link click navigates to /about without a full reload", async () => {
      await visit("/");
      const marker = (window.__ppLiveMarker = Math.random());
      await navigation("/about", () => $("#nav-about").click());
      expectPath("/about");
      expectEqual(window.__ppLiveMarker, marker, "window marker (full reload?)");
      expectHealthyPage();
    }],
    ["history.back() returns through popstate with fresh state", async () => {
      await navigation("/", () => history.back());
      expectPath("/");
      expectHealthyPage();
      expectEqual(text("#home-counter .counter-value"), "3", "counter after back");
    }],
    ["of two navigations started together the last one wins, and is one history entry", async () => {
      await visit("/");
      const entries = history.length;
      await navigation("/users/7", () => {
        pp.redirect("/about");
        pp.redirect("/users/7");
      });
      await tick(300);
      expectPath("/users/7");
      expectEqual([$("#user-page") !== null, $("#about-page") === null], [true, true], "the page asked for last");
      expectEqual(history.length, entries + 1, "one entry");
      expectHealthyPage();
      await navigation("/", () => history.back());
      expectPath("/");
    }],
    ["a redirect asked to replace takes the entry's place, and Back passes the page it replaced by", async () => {
      await visit("/");
      await visit("/about");
      const entries = history.length;
      await navigation("/users/7", () => pp.redirect("/users/7", { replace: true }));
      expectPath("/users/7");
      expectEqual([$("#user-page") !== null, $("#about-page") === null, history.length], [true, true, entries], "the page, in the same entry");
      expectHealthyPage();
      await navigation("/", () => history.back());
      expectPath("/");
      expectEqual($("#about-page"), null, "the page replaced is no entry");
      expectHealthyPage();
    }],
    ["unknown route answers 404 with the not-found page", async () => {
      const res = await fetch("/definitely-missing", { headers: { "X-PP-Navigation": "true", Accept: "text/html" } });
      expectEqual(res.status, 404, "status");
      if (!(await res.text()).replace(/\\"/g, '"').includes('id="not-found-page"')) throw new Error("not-found page not rendered");
    }],
  ];

  // Everything captured since the run started (or, in route mode, since the
  // navigation that brought this route on screen).
  const capturedTests = [
    ["no console warnings/errors", () => expectEmpty(captured.console, "console")],
    ["no failed resource loads", () => expectEmpty(captured.failedLoads, "loads")],
    ["no raw {…} network requests", () => expectEmpty(captured.braceRequests, "requests")],
    ["no raw {…} URL attribute ever reached the live DOM (browser srcset/src warnings)", () =>
      expectEmpty([...new Set(captured.rawUrlAttrs)], "connected")],
    // A page is the HTML its author wrote, made reactive: what the renderer
    // needs for itself (a key, a pp-… name) is kept off the elements.
    ["no attribute the author did not write is on a live element", () =>
      expectEmpty([...document.querySelectorAll("body *")].flatMap((el) => el.getAttributeNames().filter((n) => n === "key" || n.startsWith("pp-")).map((n) => describe(el, n))), "written by the runtime")],
    // Nor is an element it made for itself, such as a context provider's.
    ["no element the author did not write is in the page", () =>
      expectEmpty([...document.querySelectorAll("body *")].filter((el) => el.localName.startsWith("pp-")).map((el) => el.localName)
        .concat([...document.querySelectorAll("body *")].flatMap((el) => el.getAttributeNames().filter((n) => n.startsWith("data-pp-context-")).map((n) => describe(el, n)))), "made by the runtime")],
    // Nor a comment that says something no file of the page says: a place the
    // runtime holds (where children go, where a portalled element was written)
    // is a comment that says nothing.
    ["no comment the author did not write is in the page", async () => {
      const said = await authoredComments();
      const comments = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_COMMENT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const data = node.data.trim();
        if (data !== "" && !said.has(data)) comments.push(`<!--${node.data}--> in ${node.parentElement?.tagName.toLowerCase() ?? "?"}`);
      }
      expectEmpty(comments, "written by the runtime");
    }],
    ["no parked pp-inert-* attributes left after mount", () =>
      expectEmpty([...document.querySelectorAll("*")].flatMap((el) => el.getAttributeNames().filter((n) => n.startsWith("pp-inert-")).map((n) => describe(el, n))), "parked")],
  ];
  // ---------------------------------------------------------------------------

  // What the comments of the files the route on screen is made of say, trimmed:
  // the page as served, and each component's source in its `pp-app` description.
  async function authoredComments() {
    const html = await (await fetch(location.pathname + location.search, { headers: { Accept: "text/html" } })).text();
    const said = new Set();
    const note = (source) => { for (const m of source.matchAll(/<!--([\s\S]*?)-->/g)) said.add(m[1].trim()); };
    const walk = (value) => {
      if (typeof value === "string") note(value);
      else if (value && typeof value === "object") Object.values(value).forEach(walk);
    };
    note(html);
    for (const m of html.matchAll(/<script\b[^>]*\bpp-app\b[^>]*>([\s\S]*?)<\/script>/g)) {
      try { walk(JSON.parse(m[1])); } catch { /* not a description: its comments are read as text above */ }
    }
    return said;
  }

  // `/users/[id]` -> /^\/users\/[^/]+\/?$/, with the router's segment rules.
  function routePattern(route) {
    const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const source = route
      .split("/")
      .filter((seg) => seg && !/^\(.+\)$/.test(seg))
      .map((seg) => {
        if (/^\[\[\.\.\..+\]\]$/.test(seg)) return "(?:/.*)?";
        if (/^\[\.\.\..+\]$/.test(seg)) return "/.+";
        if (/^\[.+\]$/.test(seg)) return "/[^/]+";
        return "/" + escape(seg);
      })
      .join("");
    return new RegExp(`^${source}/?$`);
  }
  const routeFor = (pathname) => routes.find((r) => routePattern(r.route).test(pathname)) ?? null;

  const resetCaptured = () => {
    for (const list of Object.values(captured)) list.length = 0;
  };

  async function runTests(tests, prefix = "") {
    const results = [];
    for (const [name, fn] of tests) {
      try {
        await fn();
        results.push({ name: prefix + name, ok: true });
      } catch (error) {
        results.push({ name: prefix + name, ok: false, error: error.message });
      }
    }
    return results;
  }

  const runRouteSuite = async (entry, pathname) =>
    runTests([["page materialized with no raw {…} in URL attributes", expectHealthyPage], ...(entry?.tests ?? [])], `${pathname}: `);

  let running = false;
  let last = null;

  // The route on screen only. Runs on load and after each navigation you
  // make; "Re-run route" reloads the route first so its tests see fresh state.
  async function runCurrentRoute({ remount = false } = {}) {
    if (running) return;
    running = true;
    try {
      if (remount) {
        resetCaptured();
        renderStatus("Re-running this route…");
        await visit(location.pathname + location.search);
      }
      const pathname = location.pathname;
      const entry = routeFor(pathname);
      const results = [...(await runRouteSuite(entry, pathname)), ...(await runTests(capturedTests))];
      finish("route", entry ? entry.route : `${pathname} (no route tests yet)`, results);
    } catch (error) {
      finish("route", location.pathname, [{ name: "route run", ok: false, error: error.message }]);
    } finally {
      running = false;
      render();
    }
  }

  // Every route, then the cross-route navigation tests, then back to where
  // the run started.
  async function runAllRoutes() {
    if (running) return;
    running = true;
    const startPath = location.pathname + location.search;
    const results = [];
    try {
      resetCaptured();
      for (const entry of routes) {
        const path = entry.visit ?? entry.route;
        renderStatus(`Running all routes… ${path}`);
        try {
          await visit(path);
          results.push(...(await runRouteSuite(entry, path)));
        } catch (error) {
          results.push({ name: `${path}: navigation`, ok: false, error: error.message });
        }
      }
      renderStatus("Running all routes… navigation");
      results.push(...(await runTests(navigationTests, "navigation: ")));
      results.push(
        ...(await runTests([[`returns to ${startPath}`, async () => {
          await visit(startPath);
          expectEqual(location.pathname + location.search, startPath, "location");
        }]])),
      );
      results.push(...(await runTests(capturedTests)));
      finish("all", `(${routes.length})`, results);
    } finally {
      running = false;
      render();
    }
  }

  function finish(scope, label, results) {
    last = { scope, label, results };
    window.__ppLiveResults = { scope, results, captured: structuredClone(captured) };
  }

  // ---- Panel ----------------------------------------------------------------
  // Rebuilt after every navigation, since the body is swapped. Buttons use
  // addEventListener: an inline `onclick` would be compiled by PulsePoint.

  function panel() {
    const host = document.getElementById("pp-live-tests");
    if (!host) return null;
    host.style.cssText = "padding:8px 12px;border-bottom:1px solid #ccc;font:13px/1.5 ui-monospace,monospace";
    host.replaceChildren();
    const bar = document.createElement("div");
    bar.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;align-items:center";
    const button = (id, label, onClick) => {
      const b = document.createElement("button");
      b.type = "button";
      b.id = id;
      b.textContent = label;
      b.disabled = running;
      b.addEventListener("click", onClick);
      return b;
    };
    const status = document.createElement("strong");
    bar.append(
      button("pp-live-run-route", "Re-run route", () => runCurrentRoute({ remount: true })),
      button("pp-live-run-all", "Run all routes", runAllRoutes),
      status,
    );
    host.append(bar);
    return { host, status };
  }

  function renderStatus(message) {
    const p = panel();
    if (p) p.status.textContent = message;
  }

  function render() {
    const p = panel();
    if (!p || !last) return;
    const { results, label, scope } = last;
    const failed = results.filter((r) => !r.ok).length;
    p.status.textContent = `${scope === "all" ? "All routes" : "Route"} ${label}: ${
      failed ? `${failed} of ${results.length} failed` : `all ${results.length} passed`
    }`;
    p.status.style.color = failed ? "#b3261e" : "#1e7a34";

    const details = document.createElement("details");
    details.open = failed > 0;
    const summary = document.createElement("summary");
    summary.textContent = "Details";
    const list = document.createElement("ul");
    list.style.margin = "4px 0";
    for (const r of results) {
      const li = document.createElement("li");
      li.textContent = `${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.ok ? "" : `\n    ${r.error}`}`;
      li.style.cssText = `white-space:pre-wrap;color:${r.ok ? "inherit" : "#b3261e"}`;
      list.appendChild(li);
    }
    details.append(summary, list);
    p.host.append(details);
  }

  // Navigations you make run the new route's tests; the runner's own do not.
  // Captures start over with each of your navigations.
  document.addEventListener("pp:navigation:start", () => {
    if (!running) resetCaptured();
  });
  document.addEventListener("pp:navigation:complete", () => {
    if (running) return;
    renderStatus("Running route tests…");
    setTimeout(runCurrentRoute, 50);
  });

  // `pp.mount()` runs on DOMContentLoaded; wait for load plus the reveal frame.
  window.addEventListener("load", () => setTimeout(runCurrentRoute, 300), { once: true });
})();
