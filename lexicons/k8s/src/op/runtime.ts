/**
 * The k8s `opRuntime` provider: `chant run <op> --on k8s` runs the op as a Job
 * (#5718).
 *
 * The run itself, its record and its refusals are core's
 * (`createMachinePerRunRuntime`), and the Jobs are `./job-host.ts`. This file
 * reads the profile. Every build loads it with the plugin, so the other half
 * and the API client are imported on the first call.
 */

import { createMachinePerRunRuntime, type MachinePerRunRuntimeOptions, type MachinePerRunTarget } from "@intentius/chant/op/host";
import type { OpRuntimeProvider } from "@intentius/chant/op";
import type { K8sChantConfig, K8sRunProfile } from "../config";

/** The profile a run names, else `k8s.defaultProfile`. Never the kubeconfig's current context: a run must not land on whichever cluster that is. */
export function resolveRunProfile(k8s: K8sChantConfig | undefined, name?: string): { name: string; context: string; run: K8sRunProfile } {
  const chosen = name ?? k8s?.defaultProfile;
  if (chosen === undefined) {
    throw new Error("k8s runtime: no profile to run with. Name one with --profile, or set k8s.defaultProfile in chant.config.ts.");
  }
  const profile = k8s?.profiles?.[chosen];
  if (!profile) {
    throw new Error(`k8s runtime: no profile "${chosen}" under k8s.profiles in chant.config.ts. Declare it, or name another with --profile.`);
  }
  if (!profile.run) {
    throw new Error(`k8s runtime: profile "${chosen}" has no \`run\` block. Add k8s.profiles.${chosen}.run with a namespace and an image.`);
  }
  return { name: chosen, context: profile.context, run: profile.run };
}

// Named inline: a module a build loads imports nothing that names the API client, types included.
type HostOptions = import("./job-host").JobRunMachineHostOptions;

export type K8sOpRuntimeOptions = Omit<MachinePerRunRuntimeOptions, "name" | "resolve"> & {
  /** Build the API client for a kubeconfig context. Default: the lexicon's own connector. */
  connect?: (context: string) => ReturnType<HostOptions["connect"]>;
} & Pick<HostOptions, "pollMs" | "startTimeoutMs">;

export function createK8sOpRuntime(opts: K8sOpRuntimeOptions = {}): OpRuntimeProvider {
  const { connect, pollMs, startTimeoutMs, ...rest } = opts;
  return createMachinePerRunRuntime({
    ...rest,
    name: "k8s",
    async resolve({ profile, config }): Promise<MachinePerRunTarget> {
      const k8s = config.k8s ?? {};
      const { name, context, run } = resolveRunProfile(k8s, profile);
      const { jobRunMachineHost } = await import("./job-host");
      const open = connect ?? (async () => {
        const { defaultK8sConnector } = await import("../api/connect");
        const { client } = await defaultK8sConnector({
          context,
          client: {
            contextLabel: `bound by k8s.profiles.${name}.context`,
            ...(k8s.execCredentialPlugins ? { execAllowlist: k8s.execCredentialPlugins } : {}),
          },
        });
        return client;
      });
      return {
        host: jobRunMachineHost({ connect: () => open(context), profile: run, pollMs, startTimeoutMs }),
        ...(run.repo ? { repo: run.repo } : {}),
        ...(run.gitToken ? { gitToken: run.gitToken } : {}),
        ...(run.env ? { env: run.env } : {}),
      };
    },
  });
}
