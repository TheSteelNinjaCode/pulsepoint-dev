// Standalone Web Component. It has no dependency on the PulsePoint runtime.
class DemoPicker extends HTMLElement {
  private button = document.createElement("button");
  private item?: { name: string };

  constructor() {
    super();
    this.button.type = "button";
    this.button.addEventListener("click", () => {
      this.dispatchEvent(new CustomEvent("item-change", { detail: this.item }));
    });
    const root = this.attachShadow({ mode: "open" });
    root.append(document.createElement("slot"), this.button);
  }

  set selectedItem(item: { name: string }) {
    this.item = item;
    this.button.textContent = "Pick " + item.name;
  }
}

customElements.define("demo-picker", DemoPicker);
