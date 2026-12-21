/**
 * AZR023: VM OS disk is an unmanaged VHD
 *
 * Warns when a Virtual Machine's OS disk names a VHD (osDisk.vhd.uri). An OS
 * disk with neither managedDisk nor vhd is created as a managed disk.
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
  description: "VM OS disk is an unmanaged VHD — use a managed disk for better reliability and management",
  check: armCheck(vmManagedDisk, "AZR023"),
};
