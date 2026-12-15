# Azure Pipelines with chant

The azure-devops lexicon writes Azure Pipelines files.

- `chant run --generate azure-devops` writes one pipeline file per Op into `.azure-pipelines/`. A cron Op gets a `schedules:` entry with `always: true`; a push Op a `trigger:`; a pull-request Op runs from a branch policy's build validation.
- `chant run --generate azure-devops --spec waves.json` writes an Op waves spec as one pipeline, one stage per wave. A wave that waits at its gate fails its job: approve with `chant approve`, then rerun the stage's failed jobs.
- `chant build --components --generate azure-devops` writes the deploy or gated-wave pipeline of a component project.
- A job that trades for a cloud identity requests its OIDC token for the service connection `azureDevOps.serviceConnections.<cloud>` names, in the generator's options.
- Declare a pipeline by hand with `new Pipeline({ trigger, schedules, stages })` from `@intentius/chant-lexicon-azure-devops`, and build it with `chant build src --lexicon azure-devops -o azure-pipelines.yml`.

Add each written file as a pipeline in Azure DevOps once. Each Op's finding mode is `report` there.
