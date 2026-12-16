# Document build comparison

Runs the Build flow on your saved documents, once per model, and saves every step.
The scripts only read the database.

## 1. List your documents

`documents.json`:

```json
[
  { "link": "http://localhost:3000/document/<slug>" },
  { "link": "/document/<slug>", "name": "beam", "prompt": "Add a deflection section" },
  { "link": "/document/<slug>", "expected": { "max moment": "84 kN*m" } }
]
```

- `link`: a document in the database named by `DATABASE_URL`, which you can view. Leave it out or empty
  to run the prompt alone on a blank document. Each entry needs a link, a prompt or both.
- `name`: the folder name in the results.
- `prompt`: what you would type in Build mode. Leave it out if the linked document states the problem.
- `expected`: answers to check, written as the solver reads them (`"51.7 mA"`, `"3"`).

A test document should hold the problem, not the solution. Images must be in the document.

## 2. Run

From the project root:

```bash
pnpm tsx --env-file=.env.local scripts/eval-document-build.ts
pnpm tsx --env-file=.env.local scripts/eval-document-build.ts --models anthropic:haiku,openai:sol
```

| Option | Default | |
|---|---|---|
| `--models` | 9 models (not GPT-6.2 Astra or Gemini 4 Carbon) | `company:model`, comma separated, keys from `lib/ai/catalog.ts` |
| `--effort` | `medium` | |
| `--repeats` | `1` | |
| `--parallel` | `3` | builds at once |
| `--max-dollars` | `15` | no new build starts once this is reached; builds already running finish |

## 3. Grade

```bash
pnpm tsx --env-file=.env.local scripts/eval-document-build-grade.ts evals/document-build/results/<run>
```

Options: `--judge anthropic:opus` (default), `--effort`, `--parallel`, `--max-dollars 10`.
To compare two judges, grade twice with different `--judge` values; each writes its own files.

`expected` answers pass if any solved value is within 1% and has the same units. This does not
check that it is the right quantity; the judge does that. An expected value of zero is not supported.

## Results

```
results/<run>/
  summary.csv          one row per build
  grades-<judge>.csv   one row per graded build
  <document>/input.json
  <document>/<company>-<model>/
    1-classify.json  2-solve.json  3-write.json  document.md  totals.json
```

Document search is switched off for these runs, so no other documents are sent to any model.
