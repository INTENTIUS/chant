/**
 * AZR023: VM missing managed disk
 *
 * Warns when a Virtual Machine's OS disk does not use managed disks.
 * Managed disks provide better reliability, scalability, and
 * simplified management compared to unmanaged (VHD-based) disks.
 * The condition is the rule description `vmManagedDisk` (packages/core/src/rule-description/
 * azure/vm-managed-disk.ts), which also builds the Terraform rule of the azure set where there is one.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { vmManagedDisk } from "@intentius/chant/rule-description/azure";
import { armCheck } from "../described";

export const azr023: PostSynthCheck = {
  id: "AZR023",
  description: "VM missing managed disk — use managed disks for better reliability and management",
  check: armCheck(vmManagedDisk, "AZR023"),
};
