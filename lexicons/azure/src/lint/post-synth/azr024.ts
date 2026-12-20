/**
 * AZR024: VM missing boot diagnostics
 *
 * Warns when a Virtual Machine does not have boot diagnostics enabled.
 * Boot diagnostics helps troubleshoot VM startup failures by capturing
 * serial console output and screenshots.
 * The condition is the rule description `vmBootDiagnostics` (packages/core/src/rule-description/
 * azure/vm-boot-diagnostics.ts), which also builds the Terraform rule of the azure set where there is one.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { vmBootDiagnostics } from "@intentius/chant/rule-description/azure";
import { armCheck } from "../described";

export const azr024: PostSynthCheck = {
  id: "AZR024",
  description: "VM missing boot diagnostics — enable for troubleshooting startup failures",
  check: armCheck(vmBootDiagnostics, "AZR024"),
};
