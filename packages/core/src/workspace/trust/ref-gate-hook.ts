/** The ref gate's hook script. Apart from `ref-gate-cli.ts`, so a product's init plans a hook without the CLI (#5710). No imports. */

/** The line a hook chant writes carries, so `install` knows it may replace it. */
export const REF_GATE_HOOK_MARK = "# chant ref gate (#4867)";

/** The hook script: it runs `chant` (or `command`) with the hook's arguments and input. */
export function refGateHook(hook: "pre-receive" | "pre-push", command = "chant"): string {
  return `#!/bin/sh\n${REF_GATE_HOOK_MARK}\nexec ${command} workspace ref-gate ${hook} "$@"\n`;
}
