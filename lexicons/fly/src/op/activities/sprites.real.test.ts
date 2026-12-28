import { describe, test, expect } from "vitest";
import { spriteCreate, spriteExec, spriteDestroy, resolveSpritesEndpoint } from "./sprites";
import { spriteListDir, spriteReadFile, spriteRemove, spriteWriteFile } from "./sprite-fs";
import { spriteServiceCreate, spriteServiceDelete, spriteServiceList, spriteServiceStop } from "./sprite-services";
import { createFlyRunAgentCapability } from "../../components/run-agent";

// Real Sprites smoke test (#766), gated on `SPRITES_API_TOKEN`. Runs the WS exec
// client against the live control WebSocket at api.sprites.dev: create a
// uniquely-named sprite, exec `echo hi` (assert stdout + exit 0), exec
// `sh -c "exit 7"` (assert the exit code surfaces as 7), then destroy in a
// finally. Skips cleanly when the token is absent. The token is read from the
// environment only — never hardcode it.
//
// #5721 adds the file calls, a run-agent turn and one service. Each test prints
// the `backend` the API reports for its sprite, so a run says which version of
// Sprites it was made on. Run it with a token of a Sprites 2 organization, once
// as is and once with SPRITES_API_VERSION=2026-12-01.

const TOKEN = process.env.SPRITES_API_TOKEN;
const BASE = resolveSpritesEndpoint();

/** Poll the sprite until it reports `running` (or give up after `timeoutMs`). */
async function waitRunning(name: string, timeoutMs = 90_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await fetch(`${BASE}/v1/sprites/${encodeURIComponent(name)}`, {
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    if (res.ok) {
      const b = (await res.json().catch(() => ({}))) as { status?: string };
      if (b.status === "running") return;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
}

/** Create a uniquely named sprite, run `body`, and destroy it whatever happened. */
async function withSprite(body: (id: string) => Promise<void>): Promise<void> {
  const id = `chant-it-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    await spriteCreate({ name: id });
    await waitRunning(id);
    const res = await fetch(`${BASE}/v1/sprites/${id}`, { headers: { authorization: `Bearer ${TOKEN}` } });
    const { backend } = (await res.json()) as { backend?: string };
    console.log(`sprite ${id}: backend ${backend}, SPRITES_API_VERSION ${process.env.SPRITES_API_VERSION ?? "unset"}`);
    await body(id);
  } finally {
    await spriteDestroy({ id }).catch(() => {});
  }
}

describe("real Sprites on either version (#5721, gated on SPRITES_API_TOKEN)", () => {
  test.skipIf(!TOKEN)(
    "files: write, read, list, remove",
    () =>
      withSprite(async (id) => {
        const dir = "/home/sprite/chant-it";
        await spriteWriteFile({ id, path: `${dir}/a b`, content: "héllo\n", mkdir: true });
        expect((await spriteReadFile({ id, path: `${dir}/a b` })).content).toBe("héllo\n");
        await expect(spriteReadFile({ id, path: `${dir}/nope` })).rejects.toThrow(/: not found$/);
        expect((await spriteListDir({ id, path: dir })).map((e) => e.name)).toEqual(["a b"]);
        // On Sprites 2 the write leaves the directory owned by root.
        await spriteRemove({ id, path: dir, recursive: true, asRoot: true });
        await expect(spriteReadFile({ id, path: `${dir}/a b` })).rejects.toThrow(/: not found$/);
      }),
    180_000,
  );

  test.skipIf(!TOKEN)(
    "run-agent: a turn that writes /work/output has it collected",
    () =>
      withSprite(async (id) => {
        // On Sprites 2 the prompt's upload would make /work root's, and the agent runs as the image's `sprite` user.
        await spriteExec({ id, cmd: "sudo install -d -o sprite /work" });
        const out = await createFlyRunAgentCapability().run(
          { env: "dev", component: "real" },
          {
            agent: 'sh -c "cat /work/prompt > /work/output"',
            task: { prompt: "the prompt" },
            workspace: { spriteName: id },
          },
        );
        expect(out.checkpointId).not.toBe("");
        expect(out.turn).toMatchObject({ status: "completed", exitCode: 0 });
        expect(out.artifacts.files.map((f) => f.path)).toEqual(["/work/output"]);
      }),
    180_000,
  );

  test.skipIf(!TOKEN)(
    "services: create, list, stop, delete",
    () =>
      withSprite(async (id) => {
        const svc = await spriteServiceCreate({ id, name: "nap", cmd: "sleep", args: ["300"] });
        expect(svc.state.status).toBe("running");
        expect((await spriteServiceList({ id })).map((s) => s.name)).toContain("nap");
        // Sprites reports a service whose process ended on the stop signal as `failed` (seen 2026-12-25 on a sprites_1 backend); spritzer reports `stopped`.
        expect(["stopped", "failed"]).toContain((await spriteServiceStop({ id, name: "nap" })).state.status);
        await spriteServiceDelete({ id, name: "nap" });
      }),
    180_000,
  );
});

describe("real Sprites exec over the control WebSocket (gated on SPRITES_API_TOKEN)", () => {
  test.skipIf(!TOKEN)(
    "echo hi → exit 0; sh -c \"exit 7\" → exit 7",
    async () => {
      const name = `chant-it-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      try {
        await spriteCreate({ name });
        await waitRunning(name);

        const ok = await spriteExec({ id: name, cmd: "echo hi" });
        expect(ok.exitCode).toBe(0);
        expect(ok.stdout).toContain("hi");

        // A non-zero exit throws; capture the surfaced exit code.
        let code: number | undefined;
        try {
          await spriteExec({ id: name, cmd: 'sh -c "exit 7"' });
        } catch (err) {
          code = Number((err as Error).message.match(/exited (\d+)/)?.[1]);
        }
        expect(code).toBe(7);
      } finally {
        await spriteDestroy({ id: name }).catch(() => {});
      }
    },
    120_000,
  );
});
