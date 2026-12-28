import { describe, test, expect } from "vitest";
import { emulatorLifecycle } from "@intentius/chant/op";
import {
  MUDFLAPS_SPEC,
  mudflapsSettingsRun,
  flapsRunCommand,
  flapsRmCommand,
  flapsExistsCommand,
  flapsHealthUrl,
  flapsEndpoint,
} from "./flaps";
import { MUDFLAPS_IMAGE } from "./emulator-images";

describe("flaps (mudflaps) lifecycle commands", () => {
  test("run command uses defaults and maps the port", () => {
    expect(flapsRunCommand({})).toBe(
      `docker run -d --rm --name chant-mudflaps -p 4280:4280 ${MUDFLAPS_IMAGE}`,
    );
  });

  test("run command honors name/port/image overrides", () => {
    expect(flapsRunCommand({ name: "mf2", port: 4599, image: "ghcr.io/intentius/mudflaps:latest" })).toBe(
      "docker run -d --rm --name mf2 -p 4599:4280 ghcr.io/intentius/mudflaps:latest",
    );
  });

  test("the Docker backend gets the Docker socket, on 127.0.0.1 only", () => {
    const { runArgs, loopback } = mudflapsSettingsRun({ MUDFLAPS_BACKEND: "docker" }, { arch: "arm64", socketGroup: 998 });
    expect(loopback).toBe(true);
    expect(runArgs).toEqual([
      "--group-add", "998", "-v", "/var/run/docker.sock:/var/run/docker.sock",
      "-e", "MUDFLAPS_DOCKER_PLATFORM=linux/arm64",
      "-e", "MUDFLAPS_DOCKER_NAMESPACE=chant",
      "-e", "MUDFLAPS_DOCKER_CLEAN=1",
      "-e", "MUDFLAPS_DOCKER_CLEAN_ON_EXIT=1",
    ]);
    const command = emulatorLifecycle(MUDFLAPS_SPEC).runCommand({ settings: { MUDFLAPS_BACKEND: "docker" } });
    expect(command).toContain("-p 127.0.0.1:4280:4280 -e MUDFLAPS_BACKEND=docker --group-add ");
  });

  test("a setting that is given wins over the Docker backend's default", () => {
    const { runArgs } = mudflapsSettingsRun({ MUDFLAPS_BACKEND: "docker", MUDFLAPS_DOCKER_PLATFORM: "linux/amd64" }, { arch: "arm64", socketGroup: 0 });
    expect(runArgs?.some((a) => a.startsWith("MUDFLAPS_DOCKER_PLATFORM"))).toBe(false);
  });

  test("without the Docker backend the socket stays out of the container", () => {
    expect(mudflapsSettingsRun({ MUDFLAPS_UPDATE_PROMOTE_DELAY: "1s" })).toEqual({});
    expect(flapsRunCommand({})).not.toContain("docker.sock");
  });

  test("rm / exists / health / endpoint", () => {
    expect(flapsRmCommand("mf2")).toBe("docker rm -f mf2");
    expect(flapsExistsCommand("mf2")).toBe("docker ps -q -f name=mf2");
    expect(flapsHealthUrl(4280)).toBe("http://localhost:4280/_mudflaps/health");
    expect(flapsEndpoint(4280)).toBe("http://localhost:4280");
  });
});
