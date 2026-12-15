# @intentius/chant-lexicon-azure-devops

Azure Pipelines files from chant.

- `chant run --generate azure-devops` writes one pipeline per Op into `.azure-pipelines/`. A cron Op gets a `schedules:` entry, a push Op a `trigger:`, and a pull request Op runs as the build validation of a branch policy.
- `chant run --generate azure-devops --spec waves.json` writes an Op waves spec as one pipeline, a stage per wave, with its gates.
- `chant build --components --generate azure-devops` writes a component project's deploy or gated-wave pipeline.
- A job that trades for a cloud identity requests the pipeline's OIDC token for the service connection `azureDevOps.serviceConnections` names.
- `Pipeline` declares a pipeline file as data, and `chant build src --lexicon azure-devops` writes it.

```bash
npm install --save-dev @intentius/chant-lexicon-azure-devops
npx chant run --generate azure-devops
```

[Azure Pipelines](https://intentius.io/chant/lexicons/azure-devops/pipelines/) lists what each generator writes and what it refuses.
