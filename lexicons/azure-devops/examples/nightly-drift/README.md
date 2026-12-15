# A nightly drift check on Azure Pipelines

One pipeline checks for drift at 03:00 UTC every night, whether or not the repository changed since the last run, and never on a push or a pull request. It runs `chant run drift` on a Microsoft-hosted Ubuntu agent with the whole history checked out.

```bash
npx chant build src --lexicon azure-devops -o azure-pipelines.yml
npx chant lint src
```

Commit `azure-pipelines.yml` and add it as a pipeline in Azure DevOps.
