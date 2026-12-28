# apply-on-a-machine

The project of the tutorial
[Run an approved apply on a local machine](https://intentius.io/tutorials/apply-on-a-machine/local/).
One wave of four targets waits for an approval, then applies on a Fly Machine in
two shares. The Machine is a container that the local Fly emulator starts, so
Docker, Node and Git are enough.

| File | Holds |
|---|---|
| `note.op.ts` | An op that writes one note |
| `waves.json` | The wave: four targets, a gate that always asks, two shares |
| `tool.mjs` | A stand-in for an infrastructure tool. Its plan depends on the branch `state`, which stands in for the live infrastructure |
| `chant.config.ts` | The Fly profile: the app, the emulator's address and the repository as the machine reaches it |
| `fabricate-approval.mjs` | Edits this checkout's copy of the decision to claim an approval nobody gave |
| `move-state.mjs` | Moves the branch `state`, so an approved plan no longer matches |

The machine clones the project from a Git server, so the tutorial copies this
directory out of the chant repository and pushes it to one it starts locally.
