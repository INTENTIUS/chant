#!/usr/bin/env tsx
/** `npm run generate` for the azure-devops lexicon: writes the post-synth barrel. */
import { generate } from "./generate";

console.error(`Generated the azure-devops post-synth barrel: ${generate()} checks`);
