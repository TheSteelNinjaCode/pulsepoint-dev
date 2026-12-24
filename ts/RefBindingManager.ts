import { stateOf } from "./ComponentBoundary.js";
import { failureDetail } from "./FailureDetail.js";

export type RefBinding = {
  element: Element;
  value: any;
  cleanup?: (() => void) | undefined;
};

export type RefBindingKind = "captured" | "plain";

export class RefBindingManager {
  private bindingSeq = 0;
  private activeBindings: Map<string, RefBinding> = new Map();

  constructor(private readonly componentId: string) {}

  hasActiveBindings(): boolean {
    return this.activeBindings.size > 0;
  }

  ensureBindingId(element: Element, kind: RefBindingKind): string {
    const elementState = stateOf(element);
    const key = kind === "captured" ? "capturedRefBindingId" : "plainRefBindingId";

    if (!elementState[key]) {
      elementState[key] =
        `pprefbind_${this.componentId}_${kind}_${++this.bindingSeq}`;
    }

    return elementState[key]!;
  }

  commit(nextBindings: Map<string, RefBinding>): void {
    const committedBindings = new Map<string, RefBinding>();

    for (const [bindingId, previousBinding] of this.activeBindings.entries()) {
      const nextBinding = nextBindings.get(bindingId);

      if (!nextBinding) {
        this.detachValue(previousBinding, "[PP-ERROR] Ref cleanup failed");
        continue;
      }

      if (
        previousBinding.value !== nextBinding.value ||
        previousBinding.element !== nextBinding.element
      ) {
        this.detachValue(previousBinding, "[PP-ERROR] Ref cleanup failed");
      } else {
        committedBindings.set(bindingId, previousBinding);
      }
    }

    for (const [bindingId, nextBinding] of nextBindings.entries()) {
      const previousBinding = this.activeBindings.get(bindingId);

      if (
        previousBinding &&
        previousBinding.value === nextBinding.value &&
        previousBinding.element === nextBinding.element
      ) {
        continue;
      }

      const cleanup = this.attachValue(
        nextBinding.value,
        nextBinding.element,
        "[PP-ERROR] Ref attachment failed",
      );
      committedBindings.set(bindingId, { ...nextBinding, cleanup });
    }

    this.activeBindings = committedBindings;
  }

  clearAll(): void {
    for (const binding of this.activeBindings.values()) {
      this.detachValue(binding, "[PP-ERROR] Ref cleanup failed");
    }

    this.activeBindings.clear();
  }

  private attachValue(
    value: any,
    element: Element,
    message: string,
  ): (() => void) | undefined {
    const result = this.updateValue(value, element, message);
    return typeof result === "function" ? result : undefined;
  }

  private detachValue(binding: RefBinding, message: string): void {
    if (binding.cleanup) {
      try {
        binding.cleanup();
      } catch (e) {
        console.error(message, e, failureDetail(this.componentId, e));
      }
      return;
    }

    this.updateValue(binding.value, null, message);
  }

  private updateValue(
    value: any,
    nextValue: Element | null,
    message: string,
  ): any {
    try {
      if (typeof value === "function") {
        return value(nextValue);
      } else if (value && typeof value === "object" && "current" in value) {
        value.current = nextValue;
      }
    } catch (e) {
      console.error(message, e, failureDetail(this.componentId, e));
    }

    return undefined;
  }
}
