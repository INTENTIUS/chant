import { Composite, mergeDefaults } from "@intentius/chant/composite";
import { actionRef } from "../action-pins";
import { Step } from "../generated/index";

export interface CacheActionProps {
  path: string;
  key: string;
  restoreKeys?: string[];
  defaults?: {
    step?: Partial<ConstructorParameters<typeof Step>[0]>;
  };
}

export const CacheAction = Composite((props: CacheActionProps) => {
  const { defaults } = props;
  const withObj: Record<string, string> = {
    path: props.path,
    key: props.key,
  };
  if (props.restoreKeys !== undefined) withObj["restore-keys"] = props.restoreKeys.join("\n");

  const step = new Step(mergeDefaults({
    name: "Cache",
    uses: actionRef("actions/cache"),
    with: withObj,
  }, defaults?.step));

  return { step };
}, "Cache");
